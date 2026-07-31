/**
 * Unified-diff parsing.
 *
 * Diffs are parsed into structured hunks in the daemon rather than shipped as
 * raw patch text, so the UI can anchor inline comments to real line numbers and
 * revert an individual hunk without reimplementing patch math in the browser.
 */

import type { DiffHunk, DiffLine, DiffSource, DiffSummary, FileChangeKind, FileDiff } from "@swf/contracts";
import { branchDiff, localDiff, untrackedFilePatch } from "./git.js";

/** Diffs above this many lines are collapsed by default. */
const LARGE_DIFF_LINES = 800;

const GENERATED_EXACT = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "Cargo.lock",
  "poetry.lock",
  "go.sum",
  "composer.lock",
  "Gemfile.lock",
]);

const GENERATED_DIR = /(^|\/)(node_modules|dist|build|out|\.next|vendor\/autofactory\/.*\/dist)\//;
const GENERATED_SUFFIX = /(\.min\.(js|css)|\.map|\.snap|\.bundle\.js|\.lock)$/;

function isGenerated(path: string, changedLines: number): boolean {
  const base = path.split("/").pop() ?? path;
  if (GENERATED_EXACT.has(base)) return true;
  if (GENERATED_DIR.test(path)) return true;
  if (GENERATED_SUFFIX.test(path)) return true;
  return changedLines > LARGE_DIFF_LINES;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

interface ParsedFile {
  path: string;
  oldPath?: string;
  kind: FileChangeKind;
  binary: boolean;
  hunks: DiffHunk[];
}

/**
 * Parse the output of `git diff`. Written as an explicit line scanner rather
 * than a regex sweep because rename and binary stanzas interleave with hunks and
 * a lookahead-based parser gets them wrong.
 */
export function parsePatch(patch: string): ParsedFile[] {
  const files: ParsedFile[] = [];
  const lines = patch.split("\n");
  let current: ParsedFile | undefined;
  let hunk: DiffHunk | undefined;

  const closeHunk = (): void => {
    if (current && hunk) current.hunks.push(hunk);
    hunk = undefined;
  };

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      closeHunk();
      const match = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      const path = match?.[2] ?? match?.[1] ?? "unknown";
      current = { path, kind: "modified", binary: false, hunks: [] };
      files.push(current);
      continue;
    }
    if (!current) continue;

    if (line.startsWith("new file mode")) {
      current.kind = "added";
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      current.kind = "deleted";
      continue;
    }
    if (line.startsWith("rename from ")) {
      current.kind = "renamed";
      current.oldPath = line.slice("rename from ".length);
      continue;
    }
    if (line.startsWith("rename to ")) {
      current.kind = "renamed";
      current.path = line.slice("rename to ".length);
      continue;
    }
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      current.binary = true;
      continue;
    }
    if (line.startsWith("index ") || line.startsWith("similarity index ") || line.startsWith("old mode") || line.startsWith("new mode")) {
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      continue;
    }

    const header = line.match(HUNK_HEADER);
    if (header) {
      closeHunk();
      hunk = {
        header: line,
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      continue;
    }

    if (!hunk) continue;

    // Track line numbers as we go so inline comments can anchor to them.
    const consumed = hunk.lines;
    let oldCursor = hunk.oldStart;
    let newCursor = hunk.newStart;
    for (const previous of consumed) {
      if (previous.kind !== "add") oldCursor++;
      if (previous.kind !== "del") newCursor++;
    }

    if (line.startsWith("+")) {
      hunk.lines.push({ kind: "add", newLine: newCursor, content: line.slice(1) });
    } else if (line.startsWith("-")) {
      hunk.lines.push({ kind: "del", oldLine: oldCursor, content: line.slice(1) });
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ kind: "context", oldLine: oldCursor, newLine: newCursor, content: line.slice(1) });
    } else if (line === "\\ No newline at end of file") {
      continue;
    } else if (line === "") {
      // A bare empty line inside a hunk is an empty context line.
      hunk.lines.push({ kind: "context", oldLine: oldCursor, newLine: newCursor, content: "" });
    }
  }
  closeHunk();
  return files;
}

function countLines(hunks: DiffHunk[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add") additions++;
      else if (line.kind === "del") deletions++;
    }
  }
  return { additions, deletions };
}

function toFileDiff(parsed: ParsedFile, staged: boolean): FileDiff {
  const { additions, deletions } = countLines(parsed.hunks);
  return {
    path: parsed.path,
    oldPath: parsed.oldPath,
    kind: parsed.kind,
    additions,
    deletions,
    staged,
    binary: parsed.binary,
    generated: isGenerated(parsed.path, additions + deletions),
    hunks: parsed.hunks,
  };
}

export async function computeDiff(dir: string, source: DiffSource, base: string): Promise<DiffSummary> {
  const raw = source === "local" ? await localDiff(dir) : await branchDiff(dir, base);
  const files = parsePatch(raw.patch).map((parsed) => toFileDiff(parsed, raw.stagedPaths.has(parsed.path)));

  // Untracked files have no entry in `git diff`, so synthesize one per file.
  for (const path of raw.untrackedPaths) {
    const patch = await untrackedFilePatch(dir, path);
    const parsedFiles = parsePatch(patch);
    const parsed = parsedFiles[0];
    if (parsed) {
      files.push(toFileDiff({ ...parsed, path, kind: "added" }, false));
    } else {
      files.push({
        path,
        kind: "added",
        additions: 0,
        deletions: 0,
        staged: false,
        binary: true,
        generated: isGenerated(path, 0),
        hunks: [],
      });
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const totals = files.reduce(
    (acc, file) => ({ additions: acc.additions + file.additions, deletions: acc.deletions + file.deletions }),
    { additions: 0, deletions: 0 },
  );
  return { source, files, ...totals };
}

/**
 * Rebuild a minimal patch for one hunk, which is what `git apply --reverse`
 * needs to undo a single block without touching the rest of the file.
 */
export function buildHunkPatch(file: FileDiff, hunk: DiffHunk): string {
  const oldPath = file.kind === "added" ? "/dev/null" : `a/${file.oldPath ?? file.path}`;
  const newPath = file.kind === "deleted" ? "/dev/null" : `b/${file.path}`;
  const body: string[] = [];
  for (const line of hunk.lines) {
    const prefix = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
    body.push(`${prefix}${line.content}`);
  }
  const counts = hunk.lines.reduce(
    (acc, line) => ({
      old: acc.old + (line.kind === "add" ? 0 : 1),
      next: acc.next + (line.kind === "del" ? 0 : 1),
    }),
    { old: 0, next: 0 },
  );
  const header = `@@ -${hunk.oldStart},${counts.old} +${hunk.newStart},${counts.next} @@`;
  return [
    `diff --git a/${file.oldPath ?? file.path} b/${file.path}`,
    `--- ${oldPath}`,
    `+++ ${newPath}`,
    header,
    ...body,
    "",
  ].join("\n");
}
