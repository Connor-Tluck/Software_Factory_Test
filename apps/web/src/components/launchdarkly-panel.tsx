"use client";

/**
 * What the run created in LaunchDarkly, and how well the judges thought each
 * agent did.
 *
 * These cards are the payoff of running the chain rather than a plain coding
 * agent: the flag, the metrics, and the release manifest are real resources with
 * real URLs, and the scores come from judges comparing each agent's claims
 * against the diff the pipeline actually gathered.
 */

import { ExternalLink, Flag, FileJson, Gauge, Scale } from "lucide-react";
import type { JudgeScore, ResourceCard } from "@/lib/use-task-stream";
import { Badge, Card, EmptyState, Eyebrow } from "./ui";

const RESOURCE_META = {
  flag: { icon: Flag, label: "Feature flag" },
  metric: { icon: Gauge, label: "Metric" },
  manifest: { icon: FileJson, label: "Release manifest" },
  judge: { icon: Scale, label: "Judge" },
} as const;

export function LaunchDarklyPanel({
  resources,
  judges,
}: {
  resources: ResourceCard[];
  judges: JudgeScore[];
}) {
  if (resources.length === 0 && judges.length === 0) {
    return (
      <div className="p-5">
        <EmptyState title="Nothing created in LaunchDarkly yet" icon={<Flag className="size-6" strokeWidth={1.5} />}>
          When the chain runs, the flag it wraps your change in, the metrics it instruments, and the release manifest
          it writes all show up here with links into LaunchDarkly.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-5 py-4">
      {resources.length > 0 ? (
        <section className="mb-6">
          <Eyebrow className="mb-2">Resources</Eyebrow>
          <div className="flex flex-col gap-2">
            {resources.map((resource) => {
              const meta = RESOURCE_META[resource.kind];
              return (
                <Card key={`${resource.kind}-${resource.key}`} className="flex items-center gap-3 px-3.5 py-3">
                  <meta.icon className="size-4 shrink-0 text-accent-text" strokeWidth={1.5} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[13px] text-fg">{resource.key}</div>
                    <div className="text-[11px] text-fg-subtle">
                      {resource.detail ?? meta.label}
                    </div>
                  </div>
                  {resource.url ? (
                    <a
                      href={resource.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[12px] text-fg-muted hover:border-line-strong hover:text-fg"
                    >
                      Open
                      <ExternalLink className="size-3" strokeWidth={1.5} />
                    </a>
                  ) : null}
                </Card>
              );
            })}
          </div>
        </section>
      ) : null}

      {judges.length > 0 ? (
        <section>
          <Eyebrow className="mb-2">Judge scores</Eyebrow>
          <p className="mb-2 text-[12px] leading-relaxed text-fg-subtle">
            Each score is a LaunchDarkly judge grading one agent against the git diff the pipeline gathered for that
            step — not against what the agent said it did.
          </p>
          <div className="flex flex-col gap-2">
            {judges.map((judge) => (
              <Card key={`${judge.node}-${judge.judge}`} className="px-3.5 py-3">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg">{judge.node}</span>
                  <Badge tone={judge.score >= 0.7 ? "success" : judge.score >= 0.4 ? "warning" : "danger"}>
                    {judge.score.toFixed(2)}
                  </Badge>
                </div>
                {judge.reasoning ? (
                  <p className="mt-1.5 text-[12px] leading-relaxed text-fg-muted">{judge.reasoning}</p>
                ) : null}
              </Card>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
