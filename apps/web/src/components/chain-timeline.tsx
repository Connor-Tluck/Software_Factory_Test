"use client";

/**
 * The step timeline.
 *
 * For an AutoFactory task this is the six-agent chain, drawn from the canonical
 * node order so steps that have not run yet are visible as pending rather than
 * appearing out of nowhere. For an agent task it is the run's turns. Both come
 * from the same `step.*` events.
 */

import { AUTOFACTORY_NODE_ORDER, nodeTitle, type HarnessKind } from "@swf/contracts";
import clsx from "clsx";
import { Check, ChevronRight, Circle, Scale, X } from "lucide-react";
import { useState } from "react";
import type { JudgeScore, StepState } from "@/lib/use-task-stream";
import { Badge, EmptyState, Spinner } from "./ui";

/** Tags that already have a dedicated home in the UI. */
const REDUNDANT_TAGS = new Set(["risk_score"]);

export function ChainTimeline({
  harness,
  steps,
  judges,
}: {
  harness: HarnessKind;
  steps: StepState[];
  judges: JudgeScore[];
}) {
  const rows: Row[] =
    harness === "autofactory" ? mergeWithCanonicalChain(steps) : steps.map((step) => ({ ...step, pending: false }));

  if (rows.length === 0) {
    return (
      <div className="p-5">
        <EmptyState title={harness === "autofactory" ? "The chain has not run yet" : "No steps yet"}>
          {harness === "autofactory"
            ? "Each agent appears here as it starts, with the routing tags it produced and any judge score against its verified diff."
            : "Each turn the agent takes appears here."}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-5 py-4">
      <ol className="flex flex-col">
        {rows.map((row, index) => (
          <StepRow
            key={row.key}
            step={row}
            last={index === rows.length - 1}
            judges={judges.filter((judge) => judge.node === row.key)}
          />
        ))}
      </ol>
    </div>
  );
}

/** A timeline row, which may be a step that ran or a canonical step still pending. */
type Row = Partial<StepState> & {
  key: string;
  index: number;
  title: string;
  pending?: boolean;
};

/**
 * Show the whole chain up front, marking what has not run. A graph can route
 * around nodes, so a canonical step that never runs stays pending rather than
 * being misreported as skipped.
 */
function mergeWithCanonicalChain(steps: StepState[]): Row[] {
  const seen = new Map(steps.map((step) => [step.key, step]));
  const rows: Row[] = [];

  AUTOFACTORY_NODE_ORDER.forEach((key, index) => {
    const step = seen.get(key);
    if (step) {
      rows.push(step);
      seen.delete(key);
    } else {
      rows.push({ key, index, title: nodeTitle(key), pending: true });
    }
  });

  // Anything the live graph ran that is not in the canonical order — a custom
  // graph, or a renamed agent — is appended rather than dropped.
  for (const step of seen.values()) rows.push(step);
  return rows;
}

function StepRow({ step, last, judges }: { step: Row; last: boolean; judges: JudgeScore[] }) {
  const [open, setOpen] = useState(false);
  const pending = step.pending === true;
  const running = !pending && step.status === "running";
  const failed = !pending && step.nodeStatus !== undefined && step.nodeStatus !== "ok" && step.nodeStatus !== "completed";
  const expandable = !pending && Boolean(step.output || (step.tags && Object.keys(step.tags).length > 0));

  const tags = Object.entries(step.tags ?? {}).filter(([key]) => !REDUNDANT_TAGS.has(key));
  const risk = step.tags?.risk_score;

  return (
    <li className="flex gap-3">
      <div className="flex flex-col items-center">
        {/*
          A step that hasn't run yet is drawn as a hollow marker on the rail
          rather than a bordered circle, so the eye reads how far the chain has
          actually got instead of counting six identical rings.
        */}
        <span
          className={clsx(
            "flex size-5 shrink-0 items-center justify-center rounded-full",
            running && "bg-accent-bg text-accent-text ring-1 ring-accent",
            pending && "bg-raised text-fg-subtle",
            !pending &&
              !running &&
              (failed ? "bg-danger-bg text-danger-text" : "bg-success-bg text-success-text"),
          )}
        >
          {running ? (
            <Spinner className="size-2.5 border" />
          ) : pending ? (
            <Circle className="size-1.5 fill-current" strokeWidth={0} />
          ) : failed ? (
            <X className="size-3" strokeWidth={2.5} />
          ) : (
            <Check className="size-3" strokeWidth={2.5} />
          )}
        </span>
        {!last ? <span className="my-1 w-px flex-1 bg-line" /> : null}
      </div>

      <div className={clsx("min-w-0 flex-1", last ? "pb-1" : "pb-5")}>
        <button
          type="button"
          disabled={!expandable}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-2 text-left disabled:cursor-default"
        >
          <span className={clsx("text-sm font-medium", pending ? "text-fg-subtle" : "text-fg")}>{step.title}</span>
          {risk ? <Badge tone="warning">risk {risk}</Badge> : null}
          {judges.map((judge) => (
            <Badge key={judge.judge} tone={judge.score >= 0.7 ? "success" : judge.score >= 0.4 ? "warning" : "danger"}>
              <Scale className="size-3" strokeWidth={1.5} />
              {judge.score.toFixed(2)}
            </Badge>
          ))}
          {expandable ? (
            <ChevronRight
              className={clsx("ml-auto size-3.5 shrink-0 text-fg-subtle transition-transform", open && "rotate-90")}
              strokeWidth={1.5}
            />
          ) : null}
        </button>

        <div className="mt-1 font-mono text-[11px] text-fg-subtle">{step.key}</div>

        {tags.length > 0 ? (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {tags.map(([key, value]) => (
              <Badge key={key} mono>
                {key}={value}
              </Badge>
            ))}
          </div>
        ) : null}

        {judges.some((judge) => judge.reasoning) ? (
          <div className="mt-2 rounded-md bg-surface px-2.5 py-2">
            {judges
              .filter((judge) => judge.reasoning)
              .map((judge) => (
                <div key={judge.judge} className="text-[12px] leading-relaxed text-fg-muted">
                  <span className="font-mono text-[11px] text-fg-subtle">{judge.judge}</span> — {judge.reasoning}
                </div>
              ))}
          </div>
        ) : null}

        {open && step.output ? (
          <pre className="mt-2 max-h-80 overflow-auto rounded-md border border-line bg-surface px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-muted">
            {step.output}
          </pre>
        ) : null}
      </div>
    </li>
  );
}
