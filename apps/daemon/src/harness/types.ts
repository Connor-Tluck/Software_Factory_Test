/**
 * The harness seam.
 *
 * A harness is anything that can execute a task and describe what it did in
 * `FactoryEvent`s. The runner knows nothing about Claude or LaunchDarkly agent
 * graphs; adding a third engine means adding an implementation here, not
 * touching the runner or the UI.
 */

import type { HarnessKind, Repo, RunOutcome, Task } from "@swf/contracts";
import type { Emitter } from "../bus.js";

export interface GateRequest {
  /** Agent node key for the chain, or tool name for open-ended work. */
  node: string;
  kind: "approval" | "tool";
  risk?: number;
  detail?: string;
}

export interface HarnessContext {
  task: Task;
  repo: Repo;
  runId: string;
  /** Directory the agent runs in: the repo itself, or the task's worktree. */
  workspacePath: string;
  /** Base branch the change is measured against. */
  base: string;
  /** The prompt for this run — the task prompt, or a follow-up. */
  prompt: string;
  emit: Emitter;
  signal: AbortSignal;
  /**
   * Block until a human decides. Resolves true to proceed, false to halt.
   * This is what replaces the upstream CLI's exit-code-3-and-re-run dance and
   * the GitHub Action's PR-label dance.
   */
  requestGate(request: GateRequest): Promise<boolean>;
}

export interface HarnessResult {
  outcome: RunOutcome;
  summary?: string;
  /** Provider session id to persist, so the next run can resume this conversation. */
  sessionId?: string;
}

export interface Harness {
  readonly kind: HarnessKind;
  run(context: HarnessContext): Promise<HarnessResult>;
}
