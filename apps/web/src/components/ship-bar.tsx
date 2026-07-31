"use client";

/**
 * The ship surface: get the work onto GitHub, then hand it to the cloud.
 *
 * Cloud handoff is not a separate pipeline — the AutoFactory action is triggered
 * by the pull request, so opening the PR *is* the handoff, and what follows is
 * the same six agents running on GitHub's hardware with the Cursor and Vega
 * providers available.
 */

import type { CloudRunStatus, ShipStatus, Task } from "@swf/contracts";
import clsx from "clsx";
import { Check, Cloud, ExternalLink, GitPullRequest, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Badge, Button, Spinner, inputClass } from "./ui";

export function ShipBar({
  task,
  running,
  onShipped,
}: {
  task: Task;
  running: boolean;
  onShipped: () => Promise<void> | void;
}) {
  const [status, setStatus] = useState<ShipStatus>();
  const [cloud, setCloud] = useState<CloudRunStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState<"pr" | "cloud">();
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setStatus(await api.shipStatus(task.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [task.id]);

  useEffect(() => {
    void load();
  }, [load, running]);

  // Only poll while a cloud run is actually in flight.
  useEffect(() => {
    if (!task.prNumber) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const { status: next } = await api.cloudStatus(task.id);
        if (!cancelled) setCloud(next);
      } catch {
        // Cloud status is supplementary; the event stream is the source of truth.
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [task.id, task.prNumber, running]);

  const ship = async (mode: "pr" | "cloud") => {
    setBusy(mode);
    setError(undefined);
    try {
      if (mode === "pr") await api.createPr(task.id, { title: title.trim() || undefined, draft });
      else await api.dispatchCloud(task.id);
      setOpen(false);
      await load();
      await onShipped();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(undefined);
    }
  };

  if (!status) return null;

  const pr = status.pr;

  return (
    <div className="border-t border-line-subtle px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {pr ? (
          <>
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[13px] text-accent-text hover:underline"
            >
              <GitPullRequest className="size-3.5" strokeWidth={1.5} />#{pr.number}
              <ExternalLink className="size-3" strokeWidth={1.5} />
            </a>
            {pr.draft ? <Badge tone="neutral">draft</Badge> : null}
            {pr.state && pr.state !== "open" ? <Badge tone="neutral">{pr.state}</Badge> : null}
            {status.uncommitted > 0 ? (
              <Badge tone="warning">
                {status.uncommitted} uncommitted file{status.uncommitted === 1 ? "" : "s"}
              </Badge>
            ) : null}
          </>
        ) : (
          <span className="text-[13px] text-fg-muted">
            {status.shippable
              ? status.uncommitted > 0
                ? `${status.uncommitted} file${status.uncommitted === 1 ? "" : "s"} ready to ship`
                : status.pushed
                  ? "Branch pushed — no pull request yet"
                  : "Nothing committed yet"
              : (status.reason ?? "Not shippable")}
          </span>
        )}

        {status.templatePath && !pr ? (
          <span
            className="font-mono text-[11px] text-fg-subtle"
            title="The pull request body will include this template"
          >
            {status.templatePath}
          </span>
        ) : null}

        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            className="px-1.5"
            title="Re-check branch and pull request state"
            onClick={() => void load()}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.5} />
          </Button>
          {status.shippable ? (
            <>
              <Button
                variant={pr ? "secondary" : "primary"}
                disabled={running || busy !== undefined}
                title={running ? "Stop the run first" : undefined}
                onClick={() => (pr ? void ship("pr") : setOpen((value) => !value))}
              >
                {busy === "pr" ? <Spinner /> : <GitPullRequest className="size-3.5" strokeWidth={1.5} />}
                {pr ? "Push updates" : "Open pull request"}
              </Button>
              <Button
                disabled={running || busy !== undefined}
                title="Open or update the PR, label it, and follow the AutoFactory run on GitHub"
                onClick={() => void ship("cloud")}
              >
                {busy === "cloud" ? <Spinner /> : <Cloud className="size-3.5" strokeWidth={1.5} />}
                Run in cloud
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {!status.hasGitHubAuth && status.shippable ? (
        <p className="mt-1.5 text-[11px] text-warning-text">
          No GitHub credentials found. Add a token in Setup, or run <code>gh auth login</code>.
        </p>
      ) : null}

      {open && !pr ? (
        <div className="mt-2.5 rounded-md border border-line bg-canvas p-3">
          <label className="block text-[11px] text-fg-subtle" htmlFor="pr-title">
            Pull request title
          </label>
          <input
            id="pr-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={clsx(inputClass, "mt-1")}
          />
          <div className="mt-2 flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-[12px] text-fg-muted">
              <input type="checkbox" checked={draft} onChange={(event) => setDraft(event.target.checked)} />
              Open as draft
            </label>
            <span className="text-[11px] text-fg-subtle">
              {status.branch} → {status.base}
            </span>
            <Button
              variant="primary"
              className="ml-auto"
              disabled={busy !== undefined}
              onClick={() => void ship("pr")}
            >
              {busy === "pr" ? <Spinner /> : null}
              Commit, push, and open
            </Button>
          </div>
        </div>
      ) : null}

      {cloud ? <CloudRun status={cloud} /> : null}
      {error ? <p className="mt-1.5 text-[11px] text-danger-text">{error}</p> : null}
    </div>
  );
}

function CloudRun({ status }: { status: CloudRunStatus }) {
  const gate = status.checks.find((check) => check.conclusion === "action_required");
  const done = status.status === "completed";
  const failed = done && status.conclusion !== "success";

  return (
    <div className="mt-2.5 rounded-md border border-line bg-canvas p-3">
      <div className="flex items-center gap-2">
        <Cloud
          className={clsx("size-3.5", done ? (failed ? "text-danger-text" : "text-success-text") : "text-accent animate-pulse")}
          strokeWidth={1.5}
        />
        <a
          href={status.url}
          target="_blank"
          rel="noreferrer"
          className="truncate text-[13px] hover:text-accent-text"
        >
          {status.name}
        </a>
        <Badge tone={failed ? "danger" : done ? "success" : "accent"}>{status.conclusion ?? status.status}</Badge>
      </div>

      {gate ? (
        <p className="mt-2 rounded-md border border-warning-border bg-warning-bg px-2 py-1.5 text-[12px] text-warning-text">
          {gate.name} is waiting on a decision.{" "}
          {gate.url ? (
            <a href={gate.url} target="_blank" rel="noreferrer" className="underline">
              Review it on GitHub
            </a>
          ) : null}
        </p>
      ) : null}

      {status.jobs.map((job) => (
        <div key={job.name} className="mt-2">
          <div className="font-mono text-[11px] text-fg-subtle">{job.name}</div>
          <ul className="mt-1 space-y-0.5">
            {job.steps.map((step) => (
              <li key={step.name} className="flex items-center gap-1.5 text-[12px]">
                {step.status === "completed" ? (
                  <Check
                    className={clsx(
                      "size-3",
                      step.conclusion === "success" ? "text-success-text" : "text-danger-text",
                    )}
                    strokeWidth={2}
                  />
                ) : (
                  <Spinner className="size-2.5" />
                )}
                <span className={clsx("truncate", step.status === "completed" ? "text-fg-muted" : "text-fg")}>
                  {step.name}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
