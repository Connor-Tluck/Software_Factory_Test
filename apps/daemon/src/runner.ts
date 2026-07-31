/**
 * Run orchestration: workspace preparation, harness dispatch, gate brokering,
 * and cancellation.
 *
 * One task runs at most one run at a time; many tasks run concurrently, which is
 * what Command Center depends on.
 */

import type { HarnessKind, Repo, RunOutcome, Task } from "@swf/contracts";
import { emitterFor } from "./bus.js";
import { bus } from "./bus.js";
import { createWorktree, currentBranch, defaultBranch } from "./git.js";
import type { GateRequest, Harness, HarnessContext } from "./harness/types.js";
import {
  finishRun,
  getRepo,
  getTask,
  insertGate,
  insertRun,
  listPendingComments,
  listRuns,
  markCommentsSubmitted,
  resolveGateRow,
  transcriptLooksLive,
  updateTask,
} from "./store.js";

interface ActiveRun {
  runId: string;
  taskId: string;
  controller: AbortController;
  /** Open gates keyed by id, holding the promise resolvers the API settles. */
  gates: Map<string, (approved: boolean) => void>;
}

const active = new Map<string, ActiveRun>();
const harnesses = new Map<HarnessKind, Harness>();

export function registerHarness(harness: Harness): void {
  harnesses.set(harness.kind, harness);
}

export function isRunning(taskId: string): boolean {
  return active.has(taskId);
}

export function activeRunCount(): number {
  return active.size;
}

export class RunnerError extends Error {}

/**
 * Prepare the directory the agent will work in and record it on the task.
 *
 * `local` uses the repo's own checkout on its current branch. `worktree` gets a
 * dedicated branch and folder, which is what makes parallel agents on one repo
 * safe. `cloud` needs a pushed branch, so it borrows the worktree preparation.
 */
async function prepareWorkspace(task: Task, repo: Repo, base: string): Promise<Task> {
  if (task.workspacePath) return task;

  if (task.mode === "local") {
    const branch = (await currentBranch(repo.path)) ?? repo.defaultBranch;
    return updateTask(task.id, { workspacePath: repo.path, branch }) ?? task;
  }

  const handle = await createWorktree(repo.path, task.id, task.title, base);
  return updateTask(task.id, { workspacePath: handle.path, branch: handle.branch }) ?? task;
}

/**
 * Compose the prompt for a run. Pending inline diff comments are folded in here
 * so submitting a batch behaves like submitting a GitHub review: the agent gets
 * every comment at once instead of reacting to each as it is typed.
 */
function composePrompt(taskId: string, prompt: string): string {
  const pending = listPendingComments(taskId);
  if (pending.length === 0) return prompt;
  const rendered = pending
    .map((comment) => {
      const range =
        comment.startLine === comment.endLine
          ? `line ${comment.startLine}`
          : `lines ${comment.startLine}-${comment.endLine}`;
      return `- ${comment.path} (${range}): ${comment.text}`;
    })
    .join("\n");
  markCommentsSubmitted(pending.map((comment) => comment.id));
  const header = "Review comments to address:";
  return prompt.trim() ? `${prompt}\n\n${header}\n${rendered}` : `${header}\n${rendered}`;
}

export interface StartRunOptions {
  /** Overrides the task's stored prompt, for follow-ups. */
  prompt?: string;
}

export async function startRun(taskId: string, options: StartRunOptions = {}): Promise<string> {
  if (active.has(taskId)) throw new RunnerError("Task already has a run in progress.");

  const task = getTask(taskId);
  if (!task) throw new RunnerError(`Unknown task ${taskId}`);
  const repo = getRepo(task.repoId);
  if (!repo) throw new RunnerError(`Task ${taskId} references a repo that no longer exists.`);

  const harness = harnesses.get(task.harness);
  if (!harness) throw new RunnerError(`No harness registered for '${task.harness}'.`);

  const base = repo.defaultBranch || (await defaultBranch(repo.path));
  const prepared = await prepareWorkspace(task, repo, base);
  const workspacePath = prepared.workspacePath ?? repo.path;

  const run = insertRun(taskId, task.harness);
  const controller = new AbortController();
  const entry: ActiveRun = { runId: run.id, taskId, controller, gates: new Map() };
  active.set(taskId, entry);

  const emit = emitterFor(taskId, run.id);
  updateTask(taskId, { status: "running" });
  emit({
    type: "run.started",
    runId: run.id,
    harness: task.harness,
    mode: task.mode,
    workspacePath,
  });

  const context: HarnessContext = {
    task: prepared,
    repo,
    runId: run.id,
    workspacePath,
    base,
    prompt: composePrompt(taskId, options.prompt ?? task.prompt),
    emit,
    signal: controller.signal,
    requestGate: (request) => brokerGate(entry, emit, request),
  };

  // Deliberately not awaited: the HTTP request that started the run returns
  // immediately and the client follows progress over the event stream.
  void execute(harness, context, entry);
  return run.id;
}

async function execute(harness: Harness, context: HarnessContext, entry: ActiveRun): Promise<void> {
  let outcome: RunOutcome = "error";
  let summary: string | undefined;
  try {
    const result = await harness.run(context);
    outcome = result.outcome;
    summary = result.summary;
    if (result.sessionId) updateTask(context.task.id, { sessionId: result.sessionId });
  } catch (error) {
    outcome = context.signal.aborted ? "stopped" : "error";
    const message = error instanceof Error ? error.message : String(error);
    if (!context.signal.aborted) {
      context.emit({ type: "error", message, fatal: true });
    }
    summary = message;
  } finally {
    // Any gate still open when a run ends would otherwise hang forever.
    for (const [gateId, resolve] of entry.gates) {
      resolveGateRow(gateId, false);
      resolve(false);
    }
    entry.gates.clear();
    active.delete(context.task.id);
    finishRun(context.runId, outcome);
    updateTask(context.task.id, { status: taskStatusFor(outcome) });
    context.emit({ type: "run.finished", runId: context.runId, outcome, summary });
  }
}

function taskStatusFor(outcome: RunOutcome): Task["status"] {
  switch (outcome) {
    case "approved":
    case "completed":
      return "completed";
    case "gated":
      return "awaiting_approval";
    case "stopped":
      return "stopped";
    default:
      return "failed";
  }
}

/**
 * Open a gate and wait. The promise is settled by `resolveGate` when the user
 * answers, or by `execute`'s cleanup if the run dies first.
 */
function brokerGate(
  entry: ActiveRun,
  emit: HarnessContext["emit"],
  request: GateRequest,
): Promise<boolean> {
  const gate = insertGate({
    taskId: entry.taskId,
    runId: entry.runId,
    node: request.node,
    kind: request.kind,
    risk: request.risk,
    detail: request.detail,
  });
  updateTask(entry.taskId, { status: "awaiting_approval" });
  emit({
    type: "gate.awaiting",
    gateId: gate.id,
    node: gate.node,
    kind: gate.kind,
    risk: gate.risk,
    detail: gate.detail,
  });
  return new Promise<boolean>((resolve) => {
    entry.gates.set(gate.id, resolve);
  });
}

export function resolveGate(gateId: string, approved: boolean): boolean {
  for (const entry of active.values()) {
    const resolve = entry.gates.get(gateId);
    if (!resolve) continue;
    entry.gates.delete(gateId);
    resolveGateRow(gateId, approved);
    updateTask(entry.taskId, { status: approved ? "running" : "stopped" });
    bus.emit(entry.taskId, entry.runId, { type: "gate.resolved", gateId, approved });
    resolve(approved);
    return true;
  }
  return false;
}

export function stopRun(taskId: string): boolean {
  const entry = active.get(taskId);
  if (!entry) return false;
  // Deny any open gate first so a run parked on a decision actually unwinds.
  for (const [gateId, resolve] of entry.gates) {
    resolveGateRow(gateId, false);
    resolve(false);
  }
  entry.gates.clear();
  entry.controller.abort();
  return true;
}

export function stopAllRuns(): number {
  const ids = [...active.keys()];
  for (const id of ids) stopRun(id);
  return ids.length;
}

/**
 * Write the ending a dead process never got to write.
 *
 * A run whose daemon was killed mid-flight leaves a `run.started` with nothing
 * after it, so a client replaying the log shows the task as live and offers a
 * Stop button for a run this process has never heard of. Repairing it here is
 * what turns that button from a no-op into the thing it claims to be.
 *
 * Returns whether anything needed repairing, so callers can stay quiet in the
 * common case where the task simply was not running.
 */
export function reconcileAbandonedRun(taskId: string): boolean {
  if (active.has(taskId)) return false;
  if (!transcriptLooksLive(taskId)) return false;

  const latest = listRuns(taskId).at(-1);
  if (!latest) return false;

  const outcome = latest.outcome ?? "stopped";
  if (latest.status !== "finished") finishRun(latest.id, outcome);
  updateTask(taskId, { status: taskStatusFor(outcome) });
  bus.emit(taskId, latest.id, {
    type: "run.finished",
    runId: latest.id,
    outcome,
    summary: "This run was lost when the daemon restarted, so it is no longer active.",
  });
  return true;
}
