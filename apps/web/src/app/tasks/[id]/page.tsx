"use client";

import type { Repo, Task } from "@swf/contracts";
import clsx from "clsx";
import { ArrowRight, CornerDownLeft, GitBranch, HardDrive, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";
import { ChainTimeline } from "@/components/chain-timeline";
import { DiffPanel } from "@/components/diff-panel";
import { GateCard } from "@/components/gate-card";
import { LaunchDarklyPanel } from "@/components/launchdarkly-panel";
import { ShipBar } from "@/components/ship-bar";
import { StopRunButton } from "@/components/stop-run-button";
import { Transcript } from "@/components/transcript";
import { Badge, Button, StatusBadge, inputClass } from "@/components/ui";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { useTaskStream } from "@/lib/use-task-stream";

type RightTab = "changes" | "chain" | "launchdarkly";

export default function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { refresh } = useStore();
  const stream = useTaskStream(id);
  const [task, setTask] = useState<Task>();
  const [repo, setRepo] = useState<Repo>();
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState<RightTab>();

  const load = useCallback(async () => {
    try {
      const detail = await api.task(id);
      setTask(detail.task);
      setRepo(detail.repo);
      setTab((current) => current ?? (detail.task.harness === "autofactory" ? "chain" : "changes"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // The task row itself changes on run boundaries (status, branch, session).
  useEffect(() => {
    void load();
  }, [load, stream.running, stream.outcome]);

  if (error) {
    return <div className="px-8 py-8 text-sm text-danger-text">{error}</div>;
  }
  if (!task) {
    return <div className="px-8 py-8 text-sm text-fg-subtle">Loading task…</div>;
  }

  const activeTab = tab ?? "changes";

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-3 border-b border-line-subtle px-5 py-2.5">
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-[15px] font-semibold">{task.title}</h1>
          <div className="mt-0.5 flex items-center gap-2 text-xs text-fg-subtle">
            <span>{repo?.name}</span>
            {task.branch ? (
              <span className="flex items-center gap-1 font-mono">
                <GitBranch className="size-3" strokeWidth={1.5} />
                {task.branch}
              </span>
            ) : null}
          </div>
        </div>

        <Badge tone={task.harness === "autofactory" ? "accent" : "neutral"}>
          {task.harness === "autofactory" ? "AutoFactory chain" : "Agent"}
        </Badge>
        <ModeSwitch task={task} disabled={stream.running} onChanged={setTask} />
        <StatusBadge status={stream.running ? "running" : task.status} />

        {stream.running ? <StopRunButton taskId={task.id} onResolved={load} /> : null}
        <Button
          variant="ghost"
          title="Delete task"
          onClick={async () => {
            await api.deleteTask(task.id);
            await refresh();
            router.push("/");
          }}
        >
          <Trash2 className="size-4" strokeWidth={1.5} />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <section className="flex w-[45%] min-w-[380px] flex-col border-r border-line-subtle">
          <Transcript blocks={stream.blocks} streaming={stream.streaming} running={stream.running} />

          {stream.gates.length > 0 ? (
            <div className="flex flex-col gap-2 border-t border-line-subtle px-5 py-3">
              {stream.gates.map((gate) => (
                <GateCard key={gate.gateId} gate={gate} />
              ))}
            </div>
          ) : null}

          <Composer taskId={task.id} disabled={stream.running} />
        </section>

        <section className="flex min-w-0 flex-1 flex-col">
          {/*
            Underlined tabs, not pills. The diff toolbar directly below uses
            segmented controls for view options, and if both looked the same it
            would stop being obvious which one changes what you're looking at
            and which one changes how it's drawn.
          */}
          <nav className="flex items-center gap-4 border-b border-line-subtle px-4">
            {(
              [
                ["changes", "Changes"],
                ["chain", task.harness === "autofactory" ? "Chain" : "Steps"],
                ["launchdarkly", "LaunchDarkly"],
              ] as [RightTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-selected={activeTab === key}
                onClick={() => setTab(key)}
                className={clsx(
                  "-mb-px flex h-9 items-center gap-1.5 border-b-2 text-[13px]",
                  activeTab === key
                    ? "border-accent font-medium text-fg"
                    : "border-transparent text-fg-muted hover:text-fg",
                )}
              >
                {label}
                {key === "launchdarkly" && stream.resources.length > 0 ? (
                  <span className="tabular rounded bg-raised px-1 text-[11px] text-fg-muted">
                    {stream.resources.length}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>

          <div className="min-h-0 flex-1 overflow-hidden">
            {activeTab === "changes" ? (
              <DiffPanel
                taskId={task.id}
                diffToken={stream.diffToken}
                canComment={!stream.running}
                hasPr={Boolean(task.prNumber)}
              />
            ) : null}
            {activeTab === "chain" ? (
              <ChainTimeline harness={task.harness} steps={stream.steps} judges={stream.judges} />
            ) : null}
            {activeTab === "launchdarkly" ? (
              <LaunchDarklyPanel resources={stream.resources} judges={stream.judges} />
            ) : null}
          </div>

          <ShipBar task={task} running={stream.running} onShipped={load} />
        </section>
      </div>
    </div>
  );
}

/**
 * Move a running task's workspace between your checkout and a dedicated
 * worktree. The conversation follows because the session id lives on the task,
 * not on the directory.
 */
function ModeSwitch({
  task,
  disabled,
  onChanged,
}: {
  task: Task;
  disabled: boolean;
  onChanged: (task: Task) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const target = task.mode === "local" ? "worktree" : "local";

  if (task.mode === "cloud") return <Badge tone="accent">cloud</Badge>;

  return (
    <div className="relative">
      <Button
        variant="secondary"
        disabled={disabled || busy}
        title={`Move this task to ${target}`}
        onClick={async () => {
          setBusy(true);
          setError(undefined);
          try {
            const { task: updated } = await api.handoff(task.id, target);
            onChanged(updated);
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : String(caught));
          } finally {
            setBusy(false);
          }
        }}
      >
        {task.mode === "local" ? (
          <HardDrive className="size-3.5" strokeWidth={1.5} />
        ) : (
          <GitBranch className="size-3.5" strokeWidth={1.5} />
        )}
        {task.mode}
        <ArrowRight className="size-3 text-fg-subtle" strokeWidth={1.5} />
        {target}
      </Button>
      {error ? (
        <p className="absolute top-full right-0 z-10 mt-1 w-72 rounded-md border border-danger-border bg-raised px-2 py-1.5 text-xs text-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Composer({ taskId, disabled }: { taskId: string; disabled: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function send(): Promise<void> {
    if (!text.trim() || busy || disabled) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.followUp(taskId, text.trim());
      setText("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-line-subtle px-4 py-3">
      <div className="flex items-end gap-2">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          rows={2}
          disabled={disabled}
          placeholder={disabled ? "Stop the run to send a follow-up" : "Send a follow-up…"}
          className={clsx(inputClass, "resize-none")}
        />
        <Button variant="primary" disabled={!text.trim() || busy || disabled} onClick={() => void send()}>
          <CornerDownLeft className="size-3.5" strokeWidth={1.5} />
        </Button>
      </div>
      {error ? <p className="mt-1.5 text-xs text-danger-text">{error}</p> : null}
    </div>
  );
}
