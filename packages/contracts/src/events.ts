/**
 * The normalized event stream.
 *
 * Both harnesses emit exactly this union, which is what keeps the UI
 * harness-agnostic: a task transcript renders the same whether the work came
 * from the Claude Agent SDK or from a LaunchDarkly agent-graph walk. Adding a
 * third harness must mean writing an adapter to this union, never widening the
 * UI.
 */

import type { HarnessKind, RunOutcome } from "./models.js";

export type FactoryEvent =
  | { type: "run.started"; runId: string; harness: HarnessKind; mode: string; workspacePath: string }
  | { type: "run.finished"; runId: string; outcome: RunOutcome; summary?: string }
  /**
   * A unit of work inside a run. For the AutoFactory chain this is one agent
   * node; for Claude it is one assistant turn.
   */
  | { type: "step.started"; key: string; index: number; title: string }
  | {
      type: "step.finished";
      key: string;
      index: number;
      title: string;
      status: string;
      /** Routing tags the agent emitted (`flag_ready`, `risk_score`, …). */
      tags?: Record<string, string>;
      output?: string;
    }
  /** Streaming assistant text. Appended to the current step's transcript. */
  | { type: "message.delta"; text: string }
  /** A complete assistant message, for persistence and for non-streaming providers. */
  | { type: "message"; role: "assistant" | "user" | "system"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool.call"; id: string; name: string; input?: unknown }
  | { type: "tool.result"; id: string; name: string; ok: boolean; summary?: string }
  /** A human decision is now blocking the run. The daemon holds the run open. */
  | { type: "gate.awaiting"; gateId: string; node: string; kind: "approval" | "tool"; risk?: number; detail?: string }
  | { type: "gate.resolved"; gateId: string; approved: boolean }
  /** The working tree changed; the UI should refetch the diff. */
  | { type: "diff.changed"; files: string[] }
  /** A LaunchDarkly resource was created or reused by an agent. */
  | {
      type: "ld.resource";
      kind: "flag" | "metric" | "manifest" | "judge";
      key: string;
      url?: string;
      detail?: string;
    }
  /** A LaunchDarkly judge scored an agent's output against verified git-diff evidence. */
  | { type: "judge.score"; node: string; judge: string; score: number; reasoning?: string }
  /** Daemon-level notice. Warnings here are visible but never fatal. */
  | { type: "log"; level: "debug" | "info" | "warn" | "error"; message: string }
  | { type: "error"; message: string; fatal: boolean };

export type FactoryEventType = FactoryEvent["type"];

/**
 * What actually travels over SSE. `seq` is monotonic per task so a reconnecting
 * client can resume with `?fromSeq=` instead of replaying the whole transcript.
 */
export interface FactoryEventEnvelope {
  seq: number;
  taskId: string;
  runId?: string;
  ts: string;
  event: FactoryEvent;
}

/**
 * Human titles for the AutoFactory chain's agent nodes, so the timeline reads
 * as steps rather than config keys. Mirrors `NODE_TITLES` in the upstream CLI;
 * unknown keys (renamed agents, custom graphs) fall back to the key.
 */
export const AUTOFACTORY_NODE_TITLES: Record<string, string> = {
  "autofactory-research-planner": "Research & plan",
  "autofactory-manifest-steward": "Release manifest",
  "autofactory-flag-implementer": "Flag implementation",
  "autofactory-metrics-author": "Metrics & instrumentation",
  "autofactory-flag-testing": "Flag tests",
  "autofactory-code-reviewer": "Code review",
};

/** The chain's canonical order, used to render pending steps before they run. */
export const AUTOFACTORY_NODE_ORDER: string[] = [
  "autofactory-research-planner",
  "autofactory-manifest-steward",
  "autofactory-flag-implementer",
  "autofactory-metrics-author",
  "autofactory-flag-testing",
  "autofactory-code-reviewer",
];

export function nodeTitle(configKey: string): string {
  return AUTOFACTORY_NODE_TITLES[configKey] ?? configKey;
}
