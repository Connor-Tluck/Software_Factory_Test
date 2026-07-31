"use client";

import clsx from "clsx";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  Info,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Block } from "@/lib/use-task-stream";
import { Spinner } from "./ui";

export function Transcript({
  blocks,
  streaming,
  running,
}: {
  blocks: Block[];
  streaming: string;
  running: boolean;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);

  // Follow the stream, but stop fighting the user the moment they scroll up.
  useEffect(() => {
    if (pinned) bottom.current?.scrollIntoView({ block: "end" });
  }, [blocks.length, streaming, pinned]);

  return (
    <div
      ref={container}
      onScroll={(event) => {
        const element = event.currentTarget;
        const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
        setPinned(distance < 80);
      }}
      className="flex-1 overflow-y-auto px-5 py-4"
    >
      <div className="flex flex-col gap-3">
        {visibleBlocks(blocks).map((block) => (
          <BlockView key={block.id} block={block} />
        ))}

        {streaming ? (
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-fg">
            {streaming}
            <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse bg-accent" />
          </p>
        ) : null}

        {running && !streaming ? (
          <div className="flex items-center gap-2 text-sm text-fg-subtle">
            <Spinner />
            Working…
          </div>
        ) : null}
      </div>
      <div ref={bottom} />
    </div>
  );
}

/**
 * A failing run reports its reason twice: once as the error, then again as the
 * outcome summary. Both are correct, and printing the same paragraph in two
 * stacked red panels still looks like a mistake.
 */
function visibleBlocks(blocks: Block[]): Block[] {
  return blocks.filter((block, index) => {
    if (block.kind !== "error") return true;
    const next = blocks[index + 1];
    return !(next?.kind === "outcome" && next.summary?.trim() === block.message.trim());
  });
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "message":
      return (
        <p
          className={clsx(
            "text-sm leading-relaxed whitespace-pre-wrap",
            block.role === "assistant" ? "text-fg" : "text-fg-muted",
          )}
        >
          {block.text}
        </p>
      );

    case "thinking":
      return <Collapsible icon={<Brain className="size-3.5" strokeWidth={1.5} />} label="Thought" body={block.text} />;

    case "tool":
      return <ToolView block={block} />;

    case "log": {
      const tone =
        block.level === "error"
          ? "text-danger-text"
          : block.level === "warn"
            ? "text-warning-text"
            : "text-fg-subtle";
      const Icon = block.level === "warn" || block.level === "error" ? AlertTriangle : Info;
      return (
        <div className={clsx("flex items-start gap-2 text-[13px] leading-relaxed", tone)}>
          <Icon className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.5} />
          <span>{block.message}</span>
        </div>
      );
    }

    case "error":
      return (
        <div className="flex items-start gap-2 rounded-md bg-danger-bg px-3 py-2 text-[13px] leading-relaxed text-danger-text">
          <XCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
          <span>{block.message}</span>
        </div>
      );

    case "outcome":
      return <OutcomeView outcome={block.outcome} summary={block.summary} />;
  }
}

function ToolView({ block }: { block: Extract<Block, { kind: "tool" }> }) {
  const detail = describeInput(block.input);
  return (
    <Collapsible
      icon={
        block.done ? (
          block.ok ? (
            <CheckCircle2 className="size-3.5 text-success-text" strokeWidth={1.5} />
          ) : (
            <XCircle className="size-3.5 text-danger-text" strokeWidth={1.5} />
          )
        ) : (
          <Spinner className="size-3" />
        )
      }
      label={
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="font-mono text-[12px] text-fg">{prettyToolName(block.name)}</span>
          {detail ? <span className="truncate font-mono text-[11px] text-fg-subtle">{detail}</span> : null}
        </span>
      }
      body={block.summary}
    />
  );
}

/**
 * A collapsed row that expands to show the full payload. Tool output and
 * reasoning are usually noise, but they are the first thing you want when
 * something went wrong, so they are present and one click away.
 */
function Collapsible({
  icon,
  label,
  body,
}: {
  icon: React.ReactNode;
  label: React.ReactNode;
  body?: string;
}) {
  const [open, setOpen] = useState(false);
  const expandable = Boolean(body && body.trim());
  // A boxed card per tool call turns a long run into a stack of rectangles.
  // These are rows that only grow a surface once you open them.
  return (
    <div>
      <button
        type="button"
        disabled={!expandable}
        onClick={() => setOpen((value) => !value)}
        className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] text-fg-muted hover:bg-raised hover:text-fg disabled:cursor-default disabled:hover:bg-transparent"
      >
        {icon}
        {typeof label === "string" ? <span>{label}</span> : label}
        {expandable ? (
          <ChevronRight
            className={clsx("ml-auto size-3.5 shrink-0 text-fg-subtle transition-transform", open && "rotate-90")}
            strokeWidth={1.75}
          />
        ) : null}
      </button>
      {open && body ? (
        <pre className="mt-1 max-h-72 overflow-auto rounded-md bg-surface px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-muted">
          {body}
        </pre>
      ) : null}
    </div>
  );
}

/**
 * A run ending well is the expected case and gets a quiet rule, not a green
 * panel. Fills are spent on the endings you need to do something about.
 */
const OUTCOMES: Record<
  string,
  { label: string; icon: typeof CheckCircle2; iconTone: string; text?: string; fill?: string }
> = {
  approved: { label: "Approved by the reviewer agent", icon: CheckCircle2, iconTone: "text-success" },
  completed: { label: "Run complete", icon: CheckCircle2, iconTone: "text-success" },
  rejected: {
    label: "Rejected by the reviewer agent",
    icon: XCircle,
    iconTone: "text-danger",
    text: "text-danger-text",
    fill: "bg-danger-bg",
  },
  error: {
    label: "Run failed",
    icon: XCircle,
    iconTone: "text-danger",
    text: "text-danger-text",
    fill: "bg-danger-bg",
  },
  stalled: {
    label: "Chain stalled",
    icon: AlertTriangle,
    iconTone: "text-warning",
    text: "text-warning-text",
    fill: "bg-warning-bg",
  },
  gated: {
    label: "Paused for approval",
    icon: AlertTriangle,
    iconTone: "text-warning",
    text: "text-warning-text",
    fill: "bg-warning-bg",
  },
  stopped: { label: "Stopped", icon: CircleSlash, iconTone: "text-fg-subtle" },
};

function OutcomeView({ outcome, summary }: { outcome: string; summary?: string }) {
  const style = OUTCOMES[outcome] ?? OUTCOMES.stopped!;
  return (
    <div
      className={clsx(
        "text-[13px]",
        style.fill ? clsx("rounded-md px-3 py-2", style.fill) : "border-t border-line-subtle pt-2.5",
      )}
    >
      {/*
        On a run that went fine, the only colored pixels are the icon. Setting a
        whole line of text in green to say "this worked" is louder than the fact
        deserves.
      */}
      <div className={clsx("flex items-center gap-2 font-medium", style.text ?? "text-fg")}>
        <style.icon className={clsx("size-3.5 shrink-0", style.text ? undefined : style.iconTone)} strokeWidth={1.75} />
        {style.label}
      </div>
      {summary ? (
        <p className={clsx("mt-1 leading-relaxed whitespace-pre-wrap", style.fill ? "opacity-90" : "text-fg-muted")}>
          {summary}
        </p>
      ) : null}
    </div>
  );
}

/** `mcp__launchdarkly__create-flag` reads better as `launchdarkly / create-flag`. */
function prettyToolName(name: string): string {
  if (!name) return "tool";
  const mcp = name.match(/^mcp__(.+?)__(.+)$/);
  return mcp ? `${mcp[1]} / ${mcp[2]}` : name;
}

function describeInput(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as Record<string, unknown>;
  for (const field of ["file_path", "command", "path", "pattern", "key", "query"]) {
    const value = record[field];
    if (typeof value === "string") return value.length > 90 ? `${value.slice(0, 87)}…` : value;
  }
  return undefined;
}
