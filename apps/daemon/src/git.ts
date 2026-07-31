/**
 * Git plumbing. The daemon is the only process that runs git, so every
 * filesystem mutation the UI can trigger passes through here.
 */

import { execFile, spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { WORKTREES_DIR } from "./config.js";

const exec = promisify(execFile);

const MAX_BUFFER = 32 * 1024 * 1024;

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, maxBuffer: MAX_BUFFER });
  return stdout.replace(/\n$/, "");
}

/** Run git with a patch on stdin. `execFile` cannot do this; only the sync variants take `input`. */
async function gitWithStdin(cwd: string, args: string[], input: string): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn("git", args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`git ${args.join(" ")} failed (${code}): ${stderr.trim()}`));
    });
    child.stdin.end(input);
  });
}

/** Run git and swallow failures, for probes where "no" is a valid answer. */
async function gitOrUndefined(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    return await git(cwd, args);
  } catch {
    return undefined;
  }
}

/**
 * Run a diff that signals "there are differences" with exit code 1.
 *
 * `git diff --no-index` and `--exit-code` both do this, so treating a non-zero
 * exit as failure would throw away the patch in exactly the case we want it.
 */
async function gitDiffTolerant(cwd: string, args: string[]): Promise<string> {
  try {
    return await git(cwd, args);
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    return typeof stdout === "string" ? stdout.replace(/\n$/, "") : "";
  }
}

export async function isGitRepo(dir: string): Promise<boolean> {
  return (await gitOrUndefined(dir, ["rev-parse", "--is-inside-work-tree"])) === "true";
}

export async function currentBranch(dir: string): Promise<string | undefined> {
  const branch = await gitOrUndefined(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return !branch || branch === "HEAD" ? undefined : branch;
}

export async function headSha(dir: string): Promise<string | undefined> {
  return gitOrUndefined(dir, ["rev-parse", "HEAD"]);
}

/**
 * The repo's default branch, preferring what the remote actually points at over
 * a guess. Falls back through the usual names for repos with no origin.
 */
export async function defaultBranch(dir: string): Promise<string> {
  const symbolic = await gitOrUndefined(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (symbolic) {
    const name = symbolic.replace(/^origin\//, "");
    if (name) return name;
  }
  for (const candidate of ["main", "master", "develop"]) {
    if (await gitOrUndefined(dir, ["rev-parse", "--verify", "--quiet", candidate])) return candidate;
  }
  return (await currentBranch(dir)) ?? "main";
}

/** `owner/name` from the origin remote, whoever hosts it. Display only. */
export async function repoSlug(dir: string): Promise<string | undefined> {
  const url = await gitOrUndefined(dir, ["remote", "get-url", "origin"]);
  if (!url) return undefined;
  const match = url.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?\s*$/);
  return match?.[1];
}

/**
 * Turn a git remote into a URL a browser can open.
 *
 * Kept separate from the git call so the parsing — which is where every awkward
 * remote form lives — can be tested directly. Remotes that are local paths have
 * nowhere to link to and return undefined rather than a URL that 404s.
 */
export function webUrlFromRemote(remote: string): string | undefined {
  const trimmed = remote.trim().replace(/\/+$/, "").replace(/\.git$/, "");
  if (!trimmed) return undefined;

  // The scp-like form (`git@github.com:owner/repo`) is not a URL, so it has to be
  // matched before anything hands it to the URL parser.
  const scp = trimmed.match(/^[^@\s/]+@([^:\s/]+):(.+)$/);
  const [, scpHost, scpPath] = scp ?? [];
  if (scpHost && scpPath) return `https://${scpHost}/${scpPath.replace(/^\/+/, "")}`;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    // Some remotes carry a token or username; it must not reach the browser.
    parsed.username = "";
    parsed.password = "";
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "ssh:" || parsed.protocol === "git:") {
    // `hostname` rather than `host`: an ssh port has no meaning over https.
    return `https://${parsed.hostname}${parsed.pathname}`.replace(/\/+$/, "");
  }
  return undefined;
}

/** Browsable URL for the origin remote, for linking out to the hosted repo. */
export async function remoteWebUrl(dir: string): Promise<string | undefined> {
  const url = await gitOrUndefined(dir, ["remote", "get-url", "origin"]);
  return url ? webUrlFromRemote(url) : undefined;
}

/**
 * The same slug, but only when origin is actually GitHub.
 *
 * Shipping talks to api.github.com, so handing it a GitLab or Bitbucket slug
 * would produce a bewildering 404 against a repo that does exist — just not
 * there. `GH_HOST` covers GitHub Enterprise, matching the gh CLI's convention.
 */
export async function githubSlug(dir: string): Promise<string | undefined> {
  const url = await gitOrUndefined(dir, ["remote", "get-url", "origin"]);
  if (!url) return undefined;
  const hosts = ["github.com", ...(process.env.GH_HOST ? [process.env.GH_HOST] : [])];
  if (!hosts.some((host) => url.includes(host))) return undefined;
  return repoSlug(dir);
}

/** First base ref that resolves locally, mirroring the upstream CLI's search order. */
export async function resolveBaseRef(dir: string, base: string): Promise<string | undefined> {
  for (const ref of [`origin/${base}`, base, "origin/main", "main"]) {
    if (await gitOrUndefined(dir, ["rev-parse", "--verify", "--quiet", ref])) return ref;
  }
  return undefined;
}

export async function isDirty(dir: string): Promise<boolean> {
  const porcelain = await gitOrUndefined(dir, ["status", "--porcelain"]);
  return Boolean(porcelain && porcelain.trim().length > 0);
}

// ----------------------------------------------------------------------------
// Worktrees
// ----------------------------------------------------------------------------

export interface WorktreeHandle {
  path: string;
  branch: string;
}

function sanitizeBranchPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Create a dedicated worktree and branch for a task. This is what makes running
 * nine agents against one repo safe: each has its own checkout, so they cannot
 * see or clobber each other's edits.
 */
export async function createWorktree(
  repoPath: string,
  taskId: string,
  title: string,
  base: string,
): Promise<WorktreeHandle> {
  mkdirSync(WORKTREES_DIR, { recursive: true });
  const slug = sanitizeBranchPart(title) || "task";
  const short = taskId.slice(0, 8);
  const branch = `swf/${slug}-${short}`;
  const path = join(WORKTREES_DIR, `${basename(repoPath)}-${short}`);
  const baseRef = (await resolveBaseRef(repoPath, base)) ?? base;
  await git(repoPath, ["worktree", "add", "-b", branch, path, baseRef]);
  return { path, branch };
}

export async function removeWorktree(repoPath: string, worktreePath: string): Promise<void> {
  try {
    await git(repoPath, ["worktree", "remove", "--force", worktreePath]);
  } catch {
    // The directory may already be gone; prune so git's metadata agrees.
    rmSync(worktreePath, { recursive: true, force: true });
    await gitOrUndefined(repoPath, ["worktree", "prune"]);
  }
}

// ----------------------------------------------------------------------------
// Staging and reverting
// ----------------------------------------------------------------------------

export async function stagePaths(dir: string, paths: string[]): Promise<void> {
  await git(dir, ["add", "--", ...paths]);
}

export async function unstagePaths(dir: string, paths: string[]): Promise<void> {
  await git(dir, ["restore", "--staged", "--", ...paths]);
}

/** Throw away every edit to a path, staged or not, including untracked files. */
export async function discardPaths(dir: string, paths: string[]): Promise<void> {
  for (const path of paths) {
    const tracked = await gitOrUndefined(dir, ["ls-files", "--error-unmatch", "--", path]);
    if (tracked) {
      await gitOrUndefined(dir, ["restore", "--staged", "--worktree", "--", path]);
    } else {
      rmSync(join(dir, path), { recursive: true, force: true });
    }
  }
}

/** Apply a unified-diff fragment in reverse, which is how a single hunk is undone. */
export async function applyReversePatch(dir: string, patch: string): Promise<void> {
  await gitWithStdin(dir, ["apply", "--reverse", "-"], patch.endsWith("\n") ? patch : `${patch}\n`);
}

// ----------------------------------------------------------------------------
// Raw diff access
// ----------------------------------------------------------------------------

export interface RawDiff {
  patch: string;
  stagedPaths: Set<string>;
  untrackedPaths: string[];
}

/**
 * Uncommitted work: staged plus unstaged, with untracked files reported
 * separately so they can be rendered as additions rather than silently dropped.
 */
export async function localDiff(dir: string): Promise<RawDiff> {
  const patch = (await gitOrUndefined(dir, ["diff", "HEAD", "--find-renames", "--no-color"])) ?? "";
  const stagedList = (await gitOrUndefined(dir, ["diff", "--cached", "--name-only"])) ?? "";
  const untracked = (await gitOrUndefined(dir, ["ls-files", "--others", "--exclude-standard"])) ?? "";
  return {
    patch,
    stagedPaths: new Set(stagedList.split("\n").filter(Boolean)),
    untrackedPaths: untracked.split("\n").filter(Boolean),
  };
}

/** The task branch compared against its base, using merge-base semantics. */
export async function branchDiff(dir: string, base: string): Promise<RawDiff> {
  const baseRef = (await resolveBaseRef(dir, base)) ?? base;
  const patch =
    (await gitOrUndefined(dir, ["diff", `${baseRef}...HEAD`, "--find-renames", "--no-color"])) ?? "";
  return { patch, stagedPaths: new Set(), untrackedPaths: [] };
}

/** A single untracked file rendered as an all-additions patch. */
export async function untrackedFilePatch(dir: string, path: string): Promise<string> {
  return gitDiffTolerant(dir, ["diff", "--no-index", "--no-color", "--", "/dev/null", path]);
}

// ----------------------------------------------------------------------------
// Committing and pushing
// ----------------------------------------------------------------------------

export async function commitAll(dir: string, message: string): Promise<void> {
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", message]);
}

export async function pushBranch(dir: string, branch: string): Promise<void> {
  await git(dir, ["push", "-u", "origin", branch]);
}

export async function hasUpstream(dir: string, branch: string): Promise<boolean> {
  return Boolean(await gitOrUndefined(dir, ["rev-parse", "--verify", "--quiet", `origin/${branch}`]));
}

/**
 * Carry a worktree's work back to the repo's own checkout — the local half of a
 * handoff. Requires a clean destination, same as PostHog Desktop.
 */
export async function transferWorktreeChanges(
  fromDir: string,
  toDir: string,
  branch: string,
): Promise<void> {
  if (await isDirty(toDir)) {
    throw new Error("Destination working tree has uncommitted changes — commit or stash them first.");
  }
  const patch = (await gitOrUndefined(fromDir, ["diff", "HEAD", "--binary", "--no-color"])) ?? "";
  await git(toDir, ["checkout", branch]);
  if (patch.trim()) {
    await gitWithStdin(toDir, ["apply", "--index", "-"], patch.endsWith("\n") ? patch : `${patch}\n`);
  }
}
