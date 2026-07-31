"use client";

/**
 * Turns a task's `FactoryEvent` stream into everything the workspace renders.
 *
 * The whole UI is derived from this one reduction, which is why both harnesses
 * had to agree on a single event union: the transcript, the step timeline, the
 * gate prompts, and the LaunchDarkly resource cards all fall out of the same
 * events regardless of whether Claude or an agent graph produced them.
 */

import type { FactoryEvent, FactoryEventEnvelope, RunOutcome } from "@swf/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, subscribeToEvents } from "./api";

export type Block =
  | { id: string; kind: "message"; role: "assistant" | "user" | "system"; text: string }
  | { id: string; kind: "thinking"; text: string }
  | {
      id: string;
      kind: "tool";
      toolId: string;
      name: string;
      input?: unknown;
      done: boolean;
      ok?: boolean;
      summary?: string;
    }
  | { id: string; kind: "log"; level: "debug" | "info" | "warn" | "error"; message: string }
  | { id: string; kind: "error"; message: string; fatal: boolean }
  | { id: string; kind: "outcome"; outcome: RunOutcome; summary?: string };

export interface StepState {
  key: string;
  index: number;
  title: string;
  status: "running" | "done";
  nodeStatus?: string;
  tags?: Record<string, string>;
  output?: string;
}

export interface GateState {
  gateId: string;
  node: string;
  kind: "approval" | "tool";
  risk?: number;
  detail?: string;
}

export interface ResourceCard {
  kind: "flag" | "metric" | "manifest" | "judge";
  key: string;
  url?: string;
  detail?: string;
}

export interface JudgeScore {
  node: string;
  judge: string;
  score: number;
  reasoning?: string;
}

export interface StreamState {
  blocks: Block[];
  steps: StepState[];
  gates: GateState[];
  resources: ResourceCard[];
  judges: JudgeScore[];
  /** Bumped on every `diff.changed`, so the diff panel can refetch on change. */
  diffToken: number;
  /** Text streaming in right now, not yet committed to a message block. */
  streaming: string;
  running: boolean;
  outcome?: RunOutcome;
  lastSeq: number;
}

const EMPTY: StreamState = {
  blocks: [],
  steps: [],
  gates: [],
  resources: [],
  judges: [],
  diffToken: 0,
  streaming: "",
  running: false,
  lastSeq: 0,
};

function reduce(state: StreamState, envelope: FactoryEventEnvelope): StreamState {
  const event: FactoryEvent = envelope.event;
  const id = String(envelope.seq);
  const next: StreamState = { ...state, lastSeq: Math.max(state.lastSeq, envelope.seq) };

  switch (event.type) {
    case "run.started":
      // A new run clears transient state but keeps the transcript: follow-ups
      // read as one continuous conversation, which is the point of resuming.
      return { ...next, running: true, outcome: undefined, streaming: "", gates: [], steps: [] };

    case "run.finished":
      return {
        ...next,
        running: false,
        outcome: event.outcome,
        streaming: "",
        gates: [],
        steps: next.steps.map((step) => (step.status === "running" ? { ...step, status: "done" } : step)),
        blocks: [...next.blocks, { id, kind: "outcome", outcome: event.outcome, summary: event.summary }],
      };

    case "step.started":
      return {
        ...next,
        streaming: "",
        steps: [
          ...next.steps.filter((step) => step.key !== event.key),
          { key: event.key, index: event.index, title: event.title, status: "running" as const },
        ].sort((a, b) => a.index - b.index),
      };

    case "step.finished":
      return {
        ...next,
        streaming: "",
        steps: next.steps
          .map((step) =>
            step.key === event.key
              ? {
                  ...step,
                  title: event.title,
                  status: "done" as const,
                  nodeStatus: event.status,
                  tags: event.tags,
                  output: event.output,
                }
              : step,
          )
          .sort((a, b) => a.index - b.index),
      };

    case "message.delta":
      return { ...next, streaming: next.streaming + event.text };

    case "message": {
      // The delta buffer and the completed message are the same text; drop the
      // buffer so it is not rendered twice.
      const last = next.blocks[next.blocks.length - 1];
      if (last?.kind === "message" && last.text === event.text) return { ...next, streaming: "" };
      return {
        ...next,
        streaming: "",
        blocks: [...next.blocks, { id, kind: "message", role: event.role, text: event.text }],
      };
    }

    case "thinking":
      return { ...next, blocks: [...next.blocks, { id, kind: "thinking", text: event.text }] };

    case "tool.call":
      return {
        ...next,
        streaming: "",
        blocks: [
          ...next.blocks,
          { id, kind: "tool", toolId: event.id, name: event.name, input: event.input, done: false },
        ],
      };

    case "tool.result":
      return {
        ...next,
        blocks: next.blocks.map((block) =>
          block.kind === "tool" && block.toolId === event.id && !block.done
            ? { ...block, done: true, ok: event.ok, summary: event.summary, name: block.name || event.name }
            : block,
        ),
      };

    case "gate.awaiting":
      return {
        ...next,
        streaming: "",
        gates: [
          ...next.gates.filter((gate) => gate.gateId !== event.gateId),
          {
            gateId: event.gateId,
            node: event.node,
            kind: event.kind,
            risk: event.risk,
            detail: event.detail,
          },
        ],
      };

    case "gate.resolved":
      return { ...next, gates: next.gates.filter((gate) => gate.gateId !== event.gateId) };

    case "diff.changed":
      return { ...next, diffToken: next.diffToken + 1 };

    case "ld.resource": {
      const exists = next.resources.some(
        (resource) => resource.kind === event.kind && resource.key === event.key,
      );
      if (exists) return next;
      return {
        ...next,
        resources: [...next.resources, { kind: event.kind, key: event.key, url: event.url, detail: event.detail }],
      };
    }

    case "judge.score":
      return {
        ...next,
        judges: [
          ...next.judges.filter((judge) => !(judge.node === event.node && judge.judge === event.judge)),
          { node: event.node, judge: event.judge, score: event.score, reasoning: event.reasoning },
        ],
      };

    case "log":
      return { ...next, blocks: [...next.blocks, { id, kind: "log", level: event.level, message: event.message }] };

    case "error":
      return {
        ...next,
        blocks: [...next.blocks, { id, kind: "error", message: event.message, fatal: event.fatal }],
      };

    default:
      return next;
  }
}

export function useTaskStream(taskId: string): StreamState & { reload: () => void } {
  const [state, setState] = useState<StreamState>(EMPTY);
  const [nonce, setNonce] = useState(0);
  const seqRef = useRef(0);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    // History first, then live. Subscribing from the last replayed sequence
    // number is what makes a reload or a reconnect seamless.
    void (async () => {
      let initial = EMPTY;
      try {
        const { events } = await api.transcript(taskId);
        initial = events.reduce(reduce, EMPTY);
      } catch {
        // No history yet is a normal state for a task that has not run.
      }
      if (cancelled) return;
      seqRef.current = initial.lastSeq;
      setState(initial);

      unsubscribe = subscribeToEvents(
        taskId,
        (envelope) => {
          if (envelope.seq <= seqRef.current) return;
          seqRef.current = envelope.seq;
          setState((current) => reduce(current, envelope));
        },
        initial.lastSeq,
      );
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [taskId, nonce]);

  return useMemo(() => ({ ...state, reload }), [state, reload]);
}
