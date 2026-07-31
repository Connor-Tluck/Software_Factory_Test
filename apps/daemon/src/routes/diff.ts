import { revertHunkSchema, stagePathsSchema, followUpSchema, reviewBatchSchema } from "@swf/contracts";
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { bus } from "../bus.js";
import { buildHunkPatch, computeDiff } from "../diff.js";
import { applyReversePatch, discardPaths, stagePaths, unstagePaths } from "../git.js";
import { isRunning, startRun } from "../runner.js";
import {
  deleteComment,
  getRepo,
  getTask,
  insertComment,
  listPendingComments,
} from "../store.js";
import type { DiffSource, Task } from "@swf/contracts";

function requireTask(id: string): Task {
  const task = getTask(id);
  if (!task) throw new HTTPException(404, { message: "Unknown task." });
  return task;
}

function workspaceOf(task: Task): string {
  const repo = getRepo(task.repoId);
  const path = task.workspacePath ?? repo?.path;
  if (!path) throw new HTTPException(409, { message: "Task has no workspace yet — start it first." });
  return path;
}

function baseOf(task: Task): string {
  return getRepo(task.repoId)?.defaultBranch ?? "main";
}

export function registerDiffRoutes(app: Hono): void {
  /**
   * Default to whatever is most useful: uncommitted edits if there are any,
   * otherwise the branch against its base.
   */
  app.get("/tasks/:id/diff", async (c) => {
    const task = requireTask(c.req.param("id"));
    const dir = workspaceOf(task);
    const base = baseOf(task);
    const requested = c.req.query("source") as DiffSource | undefined;

    if (requested) return c.json(await computeDiff(dir, requested, base));

    const local = await computeDiff(dir, "local", base);
    if (local.files.length > 0) return c.json(local);
    return c.json(await computeDiff(dir, "branch", base));
  });

  app.post("/tasks/:id/diff/stage", async (c) => {
    const task = requireTask(c.req.param("id"));
    const { paths } = stagePathsSchema.parse(await c.req.json());
    await stagePaths(workspaceOf(task), paths);
    return c.json({ ok: true });
  });

  app.post("/tasks/:id/diff/unstage", async (c) => {
    const task = requireTask(c.req.param("id"));
    const { paths } = stagePathsSchema.parse(await c.req.json());
    await unstagePaths(workspaceOf(task), paths);
    return c.json({ ok: true });
  });

  app.post("/tasks/:id/diff/discard", async (c) => {
    const task = requireTask(c.req.param("id"));
    const { paths } = stagePathsSchema.parse(await c.req.json());
    await discardPaths(workspaceOf(task), paths);
    bus.emit(task.id, undefined, { type: "diff.changed", files: paths });
    return c.json({ ok: true });
  });

  /**
   * Undo one block. The hunk is re-serialized from the parsed diff and applied
   * in reverse, so the rest of the file's edits survive.
   */
  app.post("/tasks/:id/diff/revert-hunk", async (c) => {
    const task = requireTask(c.req.param("id"));
    const { path, hunkIndex } = revertHunkSchema.parse(await c.req.json());
    const dir = workspaceOf(task);
    const summary = await computeDiff(dir, "local", baseOf(task));
    const file = summary.files.find((candidate) => candidate.path === path);
    const hunk = file?.hunks[hunkIndex];
    if (!file || !hunk) throw new HTTPException(404, { message: "That hunk is no longer in the diff." });

    await applyReversePatch(dir, buildHunkPatch(file, hunk));
    bus.emit(task.id, undefined, { type: "diff.changed", files: [path] });
    return c.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // Inline review comments
  // --------------------------------------------------------------------------

  app.get("/tasks/:id/comments", (c) => c.json({ comments: listPendingComments(c.req.param("id")) }));

  /**
   * Queue an inline comment. Queuing rather than sending immediately is what
   * makes a batch behave like a GitHub review submission.
   */
  app.post("/tasks/:id/comments", async (c) => {
    const task = requireTask(c.req.param("id"));
    const body = followUpSchema.parse(await c.req.json());
    if (!body.anchor) throw new HTTPException(400, { message: "An inline comment needs a file and line range." });
    const comment = insertComment({
      taskId: task.id,
      path: body.anchor.path,
      startLine: body.anchor.startLine,
      endLine: body.anchor.endLine,
      text: body.text,
    });
    return c.json({ comment }, 201);
  });

  app.delete("/tasks/:id/comments/:commentId", (c) => {
    deleteComment(c.req.param("commentId"));
    return c.json({ ok: true });
  });

  /** Submit the queued batch, optionally adding more comments in the same call. */
  app.post("/tasks/:id/review", async (c) => {
    const task = requireTask(c.req.param("id"));
    if (isRunning(task.id)) throw new HTTPException(409, { message: "Task is still running." });

    const raw = await c.req.json().catch(() => ({}));
    const parsed = reviewBatchSchema.safeParse(raw);
    if (parsed.success) {
      for (const comment of parsed.data.comments) {
        insertComment({ taskId: task.id, ...comment });
      }
    }
    if (listPendingComments(task.id).length === 0) {
      throw new HTTPException(400, { message: "No comments to submit." });
    }
    // An empty prompt is intentional: `startRun` folds the queued comments in.
    const runId = await startRun(task.id, { prompt: "" });
    return c.json({ runId });
  });
}
