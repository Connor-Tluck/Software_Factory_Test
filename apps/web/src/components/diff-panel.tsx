"use client";

/**
 * Review surface for a task's changes.
 *
 * Hunks arrive already parsed from the daemon, which is what lets a comment
 * anchor to a real file and line range and lets a single hunk be reverted
 * without reimplementing patch math in the browser.
 */

import type { DiffHunk, DiffLine, DiffSource, DiffSummary, FileDiff, PrComment } from "@swf/contracts";
import clsx from "clsx";
import {
  Check,
  ChevronDown,
  Columns2,
  FileWarning,
  Github,
  MessageSquarePlus,
  Rows3,
  Trash2,
  Undo2,
  WholeWord,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { pairChangedLines, wordDiff, type Segment } from "@/lib/word-diff";
import { Badge, Button, EmptyState, Segmented, Spinner } from "./ui";

type ViewMode = "unified" | "split";

interface PendingComment {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  text: string;
}

export function DiffPanel({
  taskId,
  diffToken,
  canComment,
  hasPr,
}: {
  taskId: string;
  diffToken: number;
  canComment: boolean;
  /** Whether to look for GitHub review comments to anchor into the diff. */
  hasPr?: boolean;
}) {
  const [diff, setDiff] = useState<DiffSummary>();
  const [source, setSource] = useState<DiffSource>();
  const [view, setView] = useState<ViewMode>("unified");
  const [wordLevel, setWordLevel] = useState(true);
  const [comments, setComments] = useState<PendingComment[]>([]);
  const [prComments, setPrComments] = useState<PrComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [summary, pending] = await Promise.all([api.diff(taskId, source), api.comments(taskId)]);
      setDiff(summary);
      setComments(pending.comments);
      setError(undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [taskId, source]);

  const loadPrComments = useCallback(async () => {
    if (!hasPr) {
      setPrComments([]);
      return;
    }
    try {
      setPrComments((await api.prComments(taskId)).comments);
    } catch {
      // Review comments are additive; a GitHub hiccup should not blank the diff.
    }
  }, [taskId, hasPr]);

  useEffect(() => {
    void loadPrComments();
  }, [loadPrComments, diffToken]);

  // `diffToken` advances on every `diff.changed`, so edits show up as the agent
  // makes them rather than only when the run ends.
  useEffect(() => {
    void load();
  }, [load, diffToken]);

  async function mutate(action: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const commentsByPath = useMemo(() => {
    const map = new Map<string, PendingComment[]>();
    for (const comment of comments) {
      const list = map.get(comment.path) ?? [];
      list.push(comment);
      map.set(comment.path, list);
    }
    return map;
  }, [comments]);

  // Replies hang off their parent, so only top-level comments anchor to a line.
  const prByPath = useMemo(() => {
    const map = new Map<string, { comment: PrComment; replies: PrComment[] }[]>();
    for (const comment of prComments) {
      if (comment.inReplyToId) continue;
      const list = map.get(comment.path) ?? [];
      list.push({
        comment,
        replies: prComments.filter((candidate) => candidate.inReplyToId === comment.id),
      });
      map.set(comment.path, list);
    }
    return map;
  }, [prComments]);

  if (loading && !diff) {
    return (
      <div className="flex items-center gap-2 px-5 py-4 text-sm text-fg-subtle">
        <Spinner />
        Reading the working tree…
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line-subtle px-3 py-2">
        <Segmented
          value={diff?.source ?? "local"}
          onChange={(key: DiffSource) => setSource(key)}
          options={[
            { id: "local", label: "Uncommitted", hint: "Changes not yet committed" },
            { id: "branch", label: "Branch", hint: "Everything this branch adds to its base" },
          ]}
        />

        <Segmented
          value={view}
          onChange={setView}
          options={[
            { id: "unified", label: <Rows3 className="size-3.5" strokeWidth={1.75} />, hint: "Unified view" },
            { id: "split", label: <Columns2 className="size-3.5" strokeWidth={1.75} />, hint: "Split view" },
          ]}
        />

        <button
          type="button"
          aria-pressed={wordLevel}
          title="Highlight changes within a line"
          onClick={() => setWordLevel((value) => !value)}
          className={clsx(
            "inline-flex size-8 items-center justify-center rounded-md",
            wordLevel ? "bg-raised text-fg" : "text-fg-muted hover:bg-raised hover:text-fg",
          )}
        >
          <WholeWord className="size-3.5" strokeWidth={1.75} />
        </button>

        {diff ? (
          <span className="tabular ml-1 font-mono text-[11px] text-fg-subtle">
            <span className="text-success-text">+{diff.additions}</span>{" "}
            <span className="text-danger-text">−{diff.deletions}</span>
          </span>
        ) : null}

        {comments.length > 0 ? (
          <Button
            variant="primary"
            className="ml-auto"
            disabled={!canComment || busy}
            title={canComment ? undefined : "Stop the run to submit review comments"}
            onClick={() => void mutate(() => api.submitReview(taskId))}
          >
            Submit {comments.length} comment{comments.length === 1 ? "" : "s"} to agent
          </Button>
        ) : null}
      </div>

      {error ? <p className="border-b border-line-subtle px-4 py-2 text-xs text-danger-text">{error}</p> : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!diff || diff.files.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No changes yet">
              Edits the agent makes show up here as it works, before anything is committed.
            </EmptyState>
          </div>
        ) : (
          diff.files.map((file) => (
            <FileView
              key={`${file.path}-${file.kind}`}
              taskId={taskId}
              file={file}
              view={view}
              wordLevel={wordLevel}
              comments={commentsByPath.get(file.path) ?? []}
              prThreads={prByPath.get(file.path) ?? []}
              busy={busy}
              canComment={canComment}
              onMutate={mutate}
              onCommentsChanged={load}
              onPrCommentsChanged={loadPrComments}
            />
          ))
        )}
      </div>
    </div>
  );
}

export interface PrThread {
  comment: PrComment;
  replies: PrComment[];
}

function FileView({
  taskId,
  file,
  view,
  wordLevel,
  comments,
  prThreads,
  busy,
  canComment,
  onMutate,
  onCommentsChanged,
  onPrCommentsChanged,
}: {
  taskId: string;
  file: FileDiff;
  view: ViewMode;
  wordLevel: boolean;
  comments: PendingComment[];
  prThreads: PrThread[];
  busy: boolean;
  canComment: boolean;
  onMutate: (action: () => Promise<unknown>) => Promise<void>;
  onCommentsChanged: () => Promise<void>;
  onPrCommentsChanged: () => Promise<void>;
}) {
  // Lock files and build output are collapsed until asked for: they are almost
  // never what you are reviewing, and they drown out the real change.
  const [open, setOpen] = useState(!file.generated);

  return (
    <div className="border-b border-line-subtle">
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-surface/95 px-4 py-2 backdrop-blur">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronDown
            className={clsx("size-3.5 shrink-0 text-fg-subtle transition-transform", !open && "-rotate-90")}
            strokeWidth={1.5}
          />
          <span className="truncate font-mono text-[12px] text-fg">
            {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
          </span>
          <KindBadge file={file} />
          {file.generated ? (
            <Badge>
              <FileWarning className="size-3" strokeWidth={1.5} />
              generated
            </Badge>
          ) : null}
        </button>

        <span className="font-mono text-[11px]">
          <span className="text-success-text">+{file.additions}</span> <span className="text-danger-text">−{file.deletions}</span>
        </span>

        {file.staged ? <Badge tone="success">staged</Badge> : null}
        <Button
          variant="ghost"
          disabled={busy}
          title={file.staged ? "Unstage this file" : "Stage this file"}
          onClick={() =>
            void onMutate(() =>
              file.staged ? api.unstage(taskId, [file.path]) : api.stage(taskId, [file.path]),
            )
          }
        >
          <Check className="size-3.5" strokeWidth={1.5} />
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          title="Discard every change to this file"
          onClick={() => void onMutate(() => api.discard(taskId, [file.path]))}
        >
          <Trash2 className="size-3.5" strokeWidth={1.5} />
        </Button>
      </div>

      {open ? (
        file.binary ? (
          <p className="px-4 py-3 text-[13px] text-fg-subtle">Binary file — no textual diff to show.</p>
        ) : (
          file.hunks.map((hunk, hunkIndex) => (
            <HunkView
              key={`${hunk.header}-${hunkIndex}`}
              taskId={taskId}
              file={file}
              hunk={hunk}
              hunkIndex={hunkIndex}
              view={view}
              wordLevel={wordLevel}
              comments={comments}
              prThreads={prThreads}
              busy={busy}
              canComment={canComment}
              onMutate={onMutate}
              onCommentsChanged={onCommentsChanged}
              onPrCommentsChanged={onPrCommentsChanged}
            />
          ))
        )
      ) : null}

      {/*
        Comments whose line no longer exists in the diff have nowhere to anchor,
        which usually means the agent already rewrote that code. Still worth
        showing — that is exactly when you want to reply and say so.
      */}
      {open
        ? prThreads
            .filter((thread) => thread.comment.resolved || thread.comment.line === undefined)
            .map((thread) => (
              <PrCommentThread
                key={thread.comment.id}
                taskId={taskId}
                thread={thread}
                canAct={canComment}
                onChanged={onPrCommentsChanged}
              />
            ))
        : null}
    </div>
  );
}

function KindBadge({ file }: { file: FileDiff }) {
  const tones = {
    added: "success",
    deleted: "danger",
    renamed: "accent",
    modified: "neutral",
  } as const;
  return <Badge tone={tones[file.kind]}>{file.kind}</Badge>;
}

function HunkView({
  taskId,
  file,
  hunk,
  hunkIndex,
  view,
  wordLevel,
  comments,
  prThreads,
  busy,
  canComment,
  onMutate,
  onCommentsChanged,
  onPrCommentsChanged,
}: {
  taskId: string;
  file: FileDiff;
  hunk: DiffHunk;
  hunkIndex: number;
  view: ViewMode;
  wordLevel: boolean;
  comments: PendingComment[];
  prThreads: PrThread[];
  busy: boolean;
  canComment: boolean;
  onMutate: (action: () => Promise<unknown>) => Promise<void>;
  onCommentsChanged: () => Promise<void>;
  onPrCommentsChanged: () => Promise<void>;
}) {
  const [commentingLine, setCommentingLine] = useState<number>();
  const pairs = useMemo(() => (wordLevel ? pairChangedLines(hunk.lines) : new Map<number, number>()), [hunk.lines, wordLevel]);

  const wordSegments = useMemo(() => {
    const map = new Map<number, Segment[]>();
    for (const [deletionIndex, additionIndex] of pairs) {
      const before = hunk.lines[deletionIndex]?.content ?? "";
      const after = hunk.lines[additionIndex]?.content ?? "";
      const diff = wordDiff(before, after);
      map.set(deletionIndex, diff.removed);
      map.set(additionIndex, diff.added);
    }
    return map;
  }, [pairs, hunk.lines]);

  return (
    <div className="border-t border-line-subtle/60">
      <div className="flex items-center gap-2 bg-canvas px-4 py-1">
        <span className="font-mono text-[11px] text-fg-subtle">{hunk.header}</span>
        <Button
          variant="ghost"
          className="ml-auto px-1.5 py-0.5"
          disabled={busy}
          title="Revert just this hunk"
          onClick={() => void onMutate(() => api.revertHunk(taskId, file.path, hunkIndex))}
        >
          <Undo2 className="size-3.5" strokeWidth={1.5} />
        </Button>
      </div>

      <table className="w-full border-collapse font-mono text-[12px] leading-[1.55]">
        <tbody>
          {view === "unified"
            ? hunk.lines.map((line, lineIndex) => (
                <UnifiedRow
                  key={lineIndex}
                  line={line}
                  segments={wordSegments.get(lineIndex)}
                  onComment={
                    canComment && line.kind !== "del"
                      ? () => setCommentingLine(line.newLine ?? line.oldLine)
                      : undefined
                  }
                />
              ))
            : buildSplitRows(hunk.lines, pairs).map((row, rowIndex) => (
                <SplitRow
                  key={rowIndex}
                  row={row}
                  segments={wordSegments}
                  onComment={
                    canComment && row.right
                      ? () => setCommentingLine(row.right?.line.newLine ?? undefined)
                      : undefined
                  }
                />
              ))}
        </tbody>
      </table>

      {prThreads
        .filter(
          (thread) =>
            thread.comment.line !== undefined &&
            !thread.comment.resolved &&
            thread.comment.line >= hunk.newStart &&
            thread.comment.line <= hunk.newStart + hunk.newLines,
        )
        .map((thread) => (
          <PrCommentThread
            key={thread.comment.id}
            taskId={taskId}
            thread={thread}
            canAct={canComment}
            onChanged={onPrCommentsChanged}
          />
        ))}

      {comments
        .filter((comment) => comment.startLine >= hunk.newStart && comment.startLine <= hunk.newStart + hunk.newLines)
        .map((comment) => (
          <div key={comment.id} className="flex items-start gap-2 border-t border-line-subtle bg-accent-bg px-4 py-2">
            <MessageSquarePlus className="mt-0.5 size-3.5 shrink-0 text-accent-text" strokeWidth={1.5} />
            <div className="min-w-0 flex-1">
              <div className="font-mono text-[11px] text-fg-subtle">line {comment.startLine}</div>
              <p className="text-[13px] text-fg">{comment.text}</p>
            </div>
            <button
              type="button"
              title="Remove this comment"
              className="text-fg-subtle hover:text-fg"
              onClick={async () => {
                await api.deleteComment(taskId, comment.id);
                await onCommentsChanged();
              }}
            >
              <X className="size-3.5" strokeWidth={1.5} />
            </button>
          </div>
        ))}

      {commentingLine !== undefined ? (
        <CommentComposer
          line={commentingLine}
          onCancel={() => setCommentingLine(undefined)}
          onSubmit={async (text) => {
            await api.addComment(
              taskId,
              { path: file.path, startLine: commentingLine, endLine: commentingLine },
              text,
            );
            setCommentingLine(undefined);
            await onCommentsChanged();
          }}
        />
      ) : null}
    </div>
  );
}

const LINE_STYLES: Record<DiffLine["kind"], string> = {
  add: "bg-success-bg",
  del: "bg-danger-bg",
  context: "",
};

const GUTTER = "w-11 select-none px-2 text-right align-top text-fg-subtle";

function UnifiedRow({
  line,
  segments,
  onComment,
}: {
  line: DiffLine;
  segments?: Segment[];
  onComment?: () => void;
}) {
  return (
    <tr className={clsx("group", LINE_STYLES[line.kind])}>
      <td className={GUTTER}>{line.oldLine ?? ""}</td>
      <td className={GUTTER}>{line.newLine ?? ""}</td>
      <td className="w-6 select-none text-center align-top text-fg-subtle">
        {onComment ? (
          <button
            type="button"
            onClick={onComment}
            title="Comment on this line"
            className="opacity-0 transition-opacity group-hover:opacity-100"
          >
            <MessageSquarePlus className="size-3 text-accent-text" strokeWidth={1.5} />
          </button>
        ) : null}
      </td>
      <td className="w-4 select-none align-top text-fg-subtle">
        {line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}
      </td>
      <td className="pr-4 align-top whitespace-pre-wrap">
        <LineContent content={line.content} segments={segments} kind={line.kind} />
      </td>
    </tr>
  );
}

interface SplitCell {
  line: DiffLine;
  index: number;
}

interface SplitRowData {
  left?: SplitCell;
  right?: SplitCell;
}

/** Lay deletions and additions side by side, pairing them where the runs balance. */
function buildSplitRows(lines: DiffLine[], pairs: Map<number, number>): SplitRowData[] {
  const rows: SplitRowData[] = [];
  const consumed = new Set<number>();

  lines.forEach((line, index) => {
    if (consumed.has(index)) return;
    if (line.kind === "context") {
      rows.push({ left: { line, index }, right: { line, index } });
      return;
    }
    if (line.kind === "del") {
      const partner = pairs.get(index);
      if (partner !== undefined && lines[partner]) {
        consumed.add(partner);
        rows.push({ left: { line, index }, right: { line: lines[partner]!, index: partner } });
      } else {
        rows.push({ left: { line, index } });
      }
      return;
    }
    rows.push({ right: { line, index } });
  });

  return rows;
}

function SplitRow({
  row,
  segments,
  onComment,
}: {
  row: SplitRowData;
  segments: Map<number, Segment[]>;
  onComment?: () => void;
}) {
  return (
    <tr className="group">
      <td className={clsx(GUTTER, row.left && LINE_STYLES[row.left.line.kind])}>{row.left?.line.oldLine ?? ""}</td>
      <td
        className={clsx(
          "w-1/2 border-r border-line-subtle pr-3 align-top whitespace-pre-wrap",
          row.left && LINE_STYLES[row.left.line.kind],
        )}
      >
        {row.left ? (
          <LineContent
            content={row.left.line.content}
            segments={segments.get(row.left.index)}
            kind={row.left.line.kind}
          />
        ) : null}
      </td>
      <td className={clsx(GUTTER, row.right && LINE_STYLES[row.right.line.kind])}>{row.right?.line.newLine ?? ""}</td>
      <td className="w-5 select-none text-center align-top">
        {onComment ? (
          <button
            type="button"
            onClick={onComment}
            title="Comment on this line"
            className="opacity-0 transition-opacity group-hover:opacity-100"
          >
            <MessageSquarePlus className="size-3 text-accent-text" strokeWidth={1.5} />
          </button>
        ) : null}
      </td>
      <td
        className={clsx(
          "w-1/2 pr-4 align-top whitespace-pre-wrap",
          row.right && LINE_STYLES[row.right.line.kind],
        )}
      >
        {row.right ? (
          <LineContent
            content={row.right.line.content}
            segments={segments.get(row.right.index)}
            kind={row.right.line.kind}
          />
        ) : null}
      </td>
    </tr>
  );
}

function LineContent({
  content,
  segments,
  kind,
}: {
  content: string;
  segments?: Segment[];
  kind: DiffLine["kind"];
}) {
  if (!segments || kind === "context") return <>{content || " "}</>;
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === "same" ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <span
            key={index}
            className={clsx(
              "rounded-sm",
              segment.kind === "added" ? "bg-success/30 text-fg" : "bg-danger/30 text-fg",
            )}
          >
            {segment.text}
          </span>
        ),
      )}
    </>
  );
}

/**
 * A GitHub review comment, in the diff it was written against.
 *
 * The three actions are the point of reviewing here instead of on GitHub:
 * `Reply` answers the human, while `Fix` and `Ask` hand the comment to the agent
 * that wrote the code, resuming its session so it still has the context.
 */
function PrCommentThread({
  taskId,
  thread,
  canAct,
  onChanged,
}: {
  taskId: string;
  thread: PrThread;
  canAct: boolean;
  onChanged: () => Promise<void>;
}) {
  const { comment, replies } = thread;
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState<"reply" | "fix" | "ask">();
  const [error, setError] = useState<string>();

  const act = async (action: "reply" | "fix" | "ask", text?: string) => {
    setBusy(action);
    setError(undefined);
    try {
      await api.prCommentAction(taskId, comment.id, action, text);
      if (action === "reply") {
        setReply("");
        setReplying(false);
        await onChanged();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="border-t border-line-subtle bg-surface px-4 py-2.5">
      <div className="flex items-center gap-2 font-mono text-[11px] text-fg-subtle">
        <Github className="size-3.5 shrink-0 text-fg-subtle" strokeWidth={1.5} />
        <span className="text-fg-muted">@{comment.author}</span>
        {comment.line !== undefined ? <span>line {comment.line}</span> : null}
        {comment.resolved ? <Badge tone="neutral">outdated</Badge> : null}
        <a
          href={comment.url}
          target="_blank"
          rel="noreferrer"
          className="ml-auto hover:text-fg"
          title="Open on GitHub"
        >
          view
        </a>
      </div>

      <p className="mt-1.5 text-[13px] whitespace-pre-wrap text-fg">{comment.body}</p>

      {replies.map((child) => (
        <div key={child.id} className="mt-2 border-l-2 border-line pl-3">
          <div className="font-mono text-[11px] text-fg-subtle">@{child.author}</div>
          <p className="text-[13px] whitespace-pre-wrap text-fg-muted">{child.body}</p>
        </div>
      ))}

      {replying ? (
        <div className="mt-2">
          <textarea
            autoFocus
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setReplying(false);
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && reply.trim()) {
                void act("reply", reply.trim());
              }
            }}
            rows={2}
            placeholder="Reply on GitHub…"
            className="w-full resize-none rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none"
          />
          <div className="mt-1.5 flex items-center gap-2">
            <Button
              variant="primary"
              disabled={!reply.trim() || busy !== undefined}
              onClick={() => void act("reply", reply.trim())}
            >
              {busy === "reply" ? <Spinner /> : null}
              Post reply
            </Button>
            <Button variant="ghost" onClick={() => setReplying(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button className="px-2 py-1 text-[12px]" onClick={() => setReplying(true)}>
            Reply
          </Button>
          <Button
            className="px-2 py-1 text-[12px]"
            disabled={!canAct || busy !== undefined}
            title={canAct ? "Resume the agent and have it make this change" : "Stop the run first"}
            onClick={() => void act("fix")}
          >
            {busy === "fix" ? <Spinner /> : null}
            Fix with agent
          </Button>
          <Button
            className="px-2 py-1 text-[12px]"
            disabled={!canAct || busy !== undefined}
            title={canAct ? "Ask the agent to explain, without changing code" : "Stop the run first"}
            onClick={() => void act("ask")}
          >
            {busy === "ask" ? <Spinner /> : null}
            Ask agent
          </Button>
        </div>
      )}

      {error ? <p className="mt-1.5 text-[11px] text-danger-text">{error}</p> : null}
    </div>
  );
}

function CommentComposer({
  line,
  onCancel,
  onSubmit,
}: {
  line: number;
  onCancel: () => void;
  onSubmit: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="border-t border-line-subtle bg-accent-bg px-4 py-2.5">
      <div className="mb-1.5 font-mono text-[11px] text-fg-subtle">Comment on line {line}</div>
      <textarea
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && text.trim()) {
            setBusy(true);
            void onSubmit(text.trim()).finally(() => setBusy(false));
          }
        }}
        rows={2}
        placeholder="What should the agent change here?"
        className="w-full resize-none rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none"
      />
      <div className="mt-1.5 flex items-center gap-2">
        <Button
          variant="primary"
          disabled={!text.trim() || busy}
          onClick={() => {
            setBusy(true);
            void onSubmit(text.trim()).finally(() => setBusy(false));
          }}
        >
          Add comment
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <span className="text-[11px] text-fg-subtle">
          Comments are queued and sent together, like submitting a review.
        </span>
      </div>
    </div>
  );
}
