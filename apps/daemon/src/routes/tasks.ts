import { createTaskSchema, followUpSchema, handoffSchema } from "@swf/contracts";
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { isDirty, removeWorktree, transferWorktreeChanges } from "../git.js";
import { createWorktree } from "../git.js";
import { isRunning, reconcileAbandonedRun, startRun, stopAllRuns, stopRun } from "../runner.js";
import {
  deleteTask,
  getRepo,
  getTask,
  insertTask,
  listOpenGates,
  listRuns,
  listTasks,
  updateTask,
} from "../store.js";

/** First line of the prompt, trimmed, so tasks have a readable name by default. */
function deriveTitle(prompt: string): string {
  const firstLine = prompt.split("\n").find((line) => line.trim().length > 0) ?? "Untitled task";
  const trimmed = firstLine.trim();
  return trimmed.length > 72 ? `${trimmed.slice(0, 69)}…` : trimmed;
}

export function registerTaskRoutes(app: Hono): void {
  app.get("/tasks", (c) => {
    const tasks = listTasks().map((task) => ({
      ...task,
      running: isRunning(task.id),
      openGates: listOpenGates(task.id).length,
    }));
    return c.json({ tasks });
  });

  app.post("/tasks", async (c) => {
    const body = createTaskSchema.parse(await c.req.json());
    const repo = getRepo(body.repoId);
    if (!repo) throw new HTTPException(400, { message: "Unknown repo." });

    const task = insertTask({
      repoId: repo.id,
      title: body.title ?? deriveTitle(body.prompt),
      prompt: body.prompt,
      mode: body.mode,
      harness: body.harness,
    });

    if (body.start) {
      await startRun(task.id);
    }
    return c.json({ task: getTask(task.id) }, 201);
  });

  app.get("/tasks/:id", (c) => {
    const id = c.req.param("id");
    if (!getTask(id)) throw new HTTPException(404, { message: "Unknown task." });
    // Opening a task is the moment to notice that its last run died with the
    // process that was hosting it, so the answer describes the task as it is
    // rather than as the abandoned log makes it look.
    reconcileAbandonedRun(id);
    const task = getTask(id);
    if (!task) throw new HTTPException(404, { message: "Unknown task." });
    return c.json({
      task,
      repo: getRepo(task.repoId),
      runs: listRuns(task.id),
      gates: listOpenGates(task.id),
      running: isRunning(task.id),
    });
  });

  app.post("/tasks/:id/start", async (c) => {
    const id = c.req.param("id");
    if (!getTask(id)) throw new HTTPException(404, { message: "Unknown task." });
    if (isRunning(id)) throw new HTTPException(409, { message: "Task already running." });
    const runId = await startRun(id);
    return c.json({ runId });
  });

  /**
   * Send a follow-up. Resuming the provider session is what makes this a
   * continuation rather than a fresh conversation with no memory of the diff.
   */
  app.post("/tasks/:id/messages", async (c) => {
    const id = c.req.param("id");
    const task = getTask(id);
    if (!task) throw new HTTPException(404, { message: "Unknown task." });
    if (isRunning(id)) throw new HTTPException(409, { message: "Task is still running." });

    const body = followUpSchema.parse(await c.req.json());
    const prompt = body.anchor
      ? `In ${body.anchor.path} (lines ${body.anchor.startLine}-${body.anchor.endLine}): ${body.text}`
      : body.text;
    const runId = await startRun(id, { prompt });
    return c.json({ runId });
  });

  app.post("/tasks/:id/stop", (c) => {
    const id = c.req.param("id");
    if (!getTask(id)) throw new HTTPException(404, { message: "Unknown task." });
    if (stopRun(id)) return c.json({ stopped: true, reconciled: false });
    // Nothing live to abort. If the client is looking at a run this daemon lost
    // track of, ending it in the log is what the press was actually asking for.
    return c.json({ stopped: false, reconciled: reconcileAbandonedRun(id) });
  });

  app.post("/runs/stop-all", (c) => c.json({ stopped: stopAllRuns() }));

  /**
   * Move a task between local and worktree execution, carrying the branch and
   * every change with it. The conversation follows automatically because the
   * provider session id lives on the task, not on the workspace.
   */
  app.post("/tasks/:id/handoff", async (c) => {
    const id = c.req.param("id");
    const task = getTask(id);
    if (!task) throw new HTTPException(404, { message: "Unknown task." });
    if (isRunning(id)) throw new HTTPException(409, { message: "Stop the run before handing it off." });
    const repo = getRepo(task.repoId);
    if (!repo) throw new HTTPException(400, { message: "Task references a missing repo." });

    const { mode } = handoffSchema.parse(await c.req.json());
    if (mode === task.mode) return c.json({ task });
    if (mode === "cloud") {
      throw new HTTPException(400, { message: "Use the cloud dispatch endpoint to hand a task to the cloud." });
    }

    if (mode === "local") {
      if (!task.workspacePath || task.workspacePath === repo.path) {
        return c.json({ task: updateTask(id, { mode: "local", workspacePath: repo.path }) });
      }
      if (await isDirty(repo.path)) {
        throw new HTTPException(409, {
          message: "Your repo has uncommitted changes — commit or stash them before handing off to local.",
        });
      }
      await transferWorktreeChanges(task.workspacePath, repo.path, task.branch ?? repo.defaultBranch);
      await removeWorktree(repo.path, task.workspacePath);
      return c.json({ task: updateTask(id, { mode: "local", workspacePath: repo.path }) });
    }

    const handle = await createWorktree(repo.path, task.id, task.title, task.branch ?? repo.defaultBranch);
    return c.json({
      task: updateTask(id, { mode: "worktree", workspacePath: handle.path, branch: handle.branch }),
    });
  });

  app.delete("/tasks/:id", async (c) => {
    const id = c.req.param("id");
    const task = getTask(id);
    if (!task) return c.json({ ok: true });
    stopRun(id);
    const repo = getRepo(task.repoId);
    if (repo && task.workspacePath && task.workspacePath !== repo.path) {
      await removeWorktree(repo.path, task.workspacePath);
    }
    deleteTask(id);
    return c.json({ ok: true });
  });
}
