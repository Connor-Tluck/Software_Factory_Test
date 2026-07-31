"use client";

/**
 * Command Center: a grid of live agent sessions.
 *
 * The point is parallelism you can actually supervise — several worktree runs,
 * a cloud run, and a local run side by side, each showing enough to know whether
 * it needs you. Every cell reads from the store's single firehose subscription
 * rather than opening its own stream, because browsers cap concurrent SSE
 * connections per origin at six.
 */

import clsx from "clsx";
import {
  Cloud,
  Grid2x2,
  HardDrive,
  GitBranch,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RunMode } from "@swf/contracts";
import { StopRunButton } from "@/components/stop-run-button";
import { Badge, Button, EmptyState, Segmented, Select, StatusBadge, Tooltip } from "@/components/ui";
import { api, type TaskSummary } from "@/lib/api";
import { describeTask } from "@/lib/copy";
import { useFlags } from "@/lib/flags";
import { useStore } from "@/lib/store";

const STORAGE_KEY = "swf.command-center.v1";

const LAYOUTS = [
  { cols: 1, rows: 1, label: "1×1" },
  { cols: 2, rows: 1, label: "2×1" },
  { cols: 2, rows: 2, label: "2×2" },
  { cols: 3, rows: 2, label: "3×2" },
  { cols: 3, rows: 3, label: "3×3" },
] as const;

const MODE_ICONS: Record<RunMode, typeof HardDrive> = {
  local: HardDrive,
  worktree: GitBranch,
  cloud: Cloud,
};

const ZOOM_MIN = 0.7;
const ZOOM_MAX = 1.2;
const ZOOM_STEP = 0.1;

interface Layout {
  cols: number;
  rows: number;
  /** Task id per cell, index-addressed. Null is an empty slot. */
  cells: (string | null)[];
  zoom: number;
}

const DEFAULT_LAYOUT: Layout = { cols: 2, rows: 2, cells: [null, null, null, null], zoom: 1 };

function resize(layout: Layout, cols: number, rows: number): Layout {
  const size = cols * rows;
  // Keep assignments in place when growing; drop only what falls off the end.
  const cells = Array.from({ length: size }, (_, index) => layout.cells[index] ?? null);
  return { ...layout, cols, rows, cells };
}

export default function CommandCenterPage() {
  const { tasks, repos, activity, daemonError } = useStore();
  const { flags } = useFlags();
  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT);
  const [hydrated, setHydrated] = useState(false);
  const [stopping, setStopping] = useState(false);

  // Read after mount: localStorage does not exist during the server render, and
  // reading it in an initializer would produce a hydration mismatch.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Layout>;
        const cols = Math.min(3, Math.max(1, parsed.cols ?? 2));
        const rows = Math.min(3, Math.max(1, parsed.rows ?? 2));
        setLayout(
          resize(
            {
              cols,
              rows,
              cells: Array.isArray(parsed.cells) ? parsed.cells : [],
              zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, parsed.zoom ?? 1)),
            },
            cols,
            rows,
          ),
        );
      }
    } catch {
      // A corrupt layout is not worth blocking the page over.
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  }, [layout, hydrated]);

  // The cell ceiling is a flag, so it can drop under a grid that is already
  // open. Shrink to the largest allowed layout rather than silently ignoring it.
  const maxCells = flags.commandCenterMaxCells;
  const allowedLayouts = useMemo(
    () => LAYOUTS.filter((option) => option.cols * option.rows <= maxCells),
    [maxCells],
  );

  useEffect(() => {
    if (!hydrated) return;
    setLayout((current) => {
      if (current.cols * current.rows <= maxCells) return current;
      const fallback = [...LAYOUTS]
        .filter((option) => option.cols * option.rows <= maxCells)
        .pop() ?? LAYOUTS[0];
      return resize(current, fallback.cols, fallback.rows);
    });
  }, [maxCells, hydrated]);

  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const repoNames = useMemo(() => new Map(repos.map((repo) => [repo.id, repo.name])), [repos]);
  const assigned = useMemo(
    () => new Set(layout.cells.filter((id): id is string => Boolean(id))),
    [layout.cells],
  );

  const assign = useCallback((index: number, taskId: string | null) => {
    setLayout((current) => {
      const cells = [...current.cells];
      // A task may only occupy one cell, so moving it clears the old one.
      if (taskId) {
        for (let i = 0; i < cells.length; i++) if (cells[i] === taskId) cells[i] = null;
      }
      cells[index] = taskId;
      return { ...current, cells };
    });
  }, []);

  const fill = useCallback(() => {
    setLayout((current) => {
      const cells = [...current.cells];
      const taken = new Set(cells.filter((id): id is string => Boolean(id)));
      // Anything live or blocked on a human first, then the most recent.
      const candidates = [...tasks]
        .sort((a, b) => score(b) - score(a) || b.updatedAt.localeCompare(a.updatedAt))
        .filter((task) => !taken.has(task.id));
      for (let index = 0; index < cells.length && candidates.length > 0; index++) {
        if (!cells[index]) cells[index] = candidates.shift()?.id ?? null;
      }
      return { ...current, cells };
    });
  }, [tasks]);

  const stopAll = async () => {
    setStopping(true);
    try {
      await api.stopAll();
    } finally {
      setStopping(false);
    }
  };

  const liveCount = layout.cells.filter((id) => id && byId.get(id)?.running).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line-subtle px-6 py-3">
        <div className="flex items-center gap-2">
          <Grid2x2 className="size-4 text-fg-muted" strokeWidth={1.5} />
          <h1 className="font-display text-[15px] font-semibold">Command Center</h1>
          <span className="text-xs text-fg-subtle">
            {liveCount} of {layout.cells.length} live
          </span>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Segmented
            value={`${layout.cols}x${layout.rows}`}
            onChange={(id) => {
              const [cols, rows] = id.split("x").map(Number);
              setLayout((current) => resize(current, cols, rows));
            }}
            options={allowedLayouts.map((option) => ({
              id: `${option.cols}x${option.rows}`,
              hint: `Watch up to ${option.cols * option.rows} task${option.cols * option.rows === 1 ? "" : "s"} at once.`,
              label: <span className="font-mono">{option.label}</span>,
            }))}
          />

          <Tooltip content="Scale every cell down to fit more on screen, or up to read the logs.">
            <div className="flex h-8 items-center gap-0.5 rounded-md bg-canvas p-0.5">
              <button
                type="button"
                aria-label="Zoom out"
                disabled={layout.zoom <= ZOOM_MIN + 0.001}
                onClick={() =>
                  setLayout((current) => ({
                    ...current,
                    zoom: Math.max(ZOOM_MIN, Number((current.zoom - ZOOM_STEP).toFixed(2))),
                  }))
                }
                className="inline-flex size-7 items-center justify-center rounded text-fg-muted hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-40"
              >
                <Minus className="size-3.5" strokeWidth={1.75} />
              </button>
              <span className="tabular w-9 text-center text-[11px] text-fg-muted">
                {Math.round(layout.zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={layout.zoom >= ZOOM_MAX - 0.001}
                onClick={() =>
                  setLayout((current) => ({
                    ...current,
                    zoom: Math.min(ZOOM_MAX, Number((current.zoom + ZOOM_STEP).toFixed(2))),
                  }))
                }
                className="inline-flex size-7 items-center justify-center rounded text-fg-muted hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-40"
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </Tooltip>

          <Tooltip content="Drop the tasks that most need you into the empty cells — open approval gates first, then running, then failed.">
            <Button onClick={fill}>
              <Maximize2 className="size-3.5" strokeWidth={1.75} />
              Fill
            </Button>
          </Tooltip>
          <Tooltip content="Empty every cell. This only changes what you are watching; the runs keep going.">
            <Button
              onClick={() => setLayout((current) => ({ ...current, cells: current.cells.map(() => null) }))}
            >
              <RotateCcw className="size-3.5" strokeWidth={1.75} />
              Clear
            </Button>
          </Tooltip>
          <Tooltip
            content={
              liveCount === 0
                ? "Nothing on the grid is running."
                : `Stop all ${liveCount} running task${liveCount === 1 ? "" : "s"}. Work already written to disk stays.`
            }
          >
            <Button variant="danger" onClick={() => void stopAll()} disabled={stopping || liveCount === 0}>
              <Square className="size-3.5" strokeWidth={1.75} />
              Stop all
            </Button>
          </Tooltip>
        </div>
      </header>

      {daemonError ? (
        <div className="border-b border-danger-border bg-danger-bg px-6 py-2 text-xs text-danger-text">
          Daemon unreachable — cells will stay stale until it is back. {daemonError}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto p-4" style={{ zoom: layout.zoom }}>
        {tasks.length === 0 ? (
          <EmptyState title="No tasks yet" icon={<Grid2x2 className="size-6" strokeWidth={1.5} />}>
            Command Center mirrors tasks you have already started. Kick a few off from the{" "}
            <Link href="/" className="text-accent-text underline-offset-2 hover:underline">
              task list
            </Link>{" "}
            — worktree mode is the one that is safe to run several of at once.
          </EmptyState>
        ) : (
          <div
            className="grid h-full gap-3"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${layout.rows}, minmax(220px, 1fr))`,
            }}
          >
            {layout.cells.map((taskId, index) => (
              <Cell
                key={index}
                task={taskId ? byId.get(taskId) : undefined}
                missing={Boolean(taskId && !byId.has(taskId))}
                repoName={taskId ? repoNames.get(byId.get(taskId)?.repoId ?? "") : undefined}
                lines={taskId ? activity[taskId] : undefined}
                candidates={tasks.filter((task) => !assigned.has(task.id))}
                onAssign={(id) => assign(index, id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Ordering weight for Fill: things needing a human, then things running. */
function score(task: TaskSummary): number {
  if (task.openGates > 0) return 3;
  if (task.running) return 2;
  return task.status === "failed" ? 1 : 0;
}

function Cell({
  task,
  missing,
  repoName,
  lines,
  candidates,
  onAssign,
}: {
  task?: TaskSummary;
  missing: boolean;
  repoName?: string;
  lines?: string[];
  candidates: TaskSummary[];
  onAssign: (taskId: string | null) => void;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);

  // Follow the tail, but stop fighting the user the moment they scroll up.
  useEffect(() => {
    const node = logRef.current;
    if (!node || !pinnedToBottom.current) return;
    node.scrollTop = node.scrollHeight;
  }, [lines]);

  if (missing) {
    return (
      <Shell>
        <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-fg-subtle">
          That task was deleted.
          <Button onClick={() => onAssign(null)}>Clear cell</Button>
        </div>
      </Shell>
    );
  }

  if (!task) {
    return (
      <Shell dashed>
        <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
          <span className="flex size-7 items-center justify-center rounded-full bg-raised text-fg-subtle">
            <Plus className="size-3.5" strokeWidth={2} />
          </span>
          {candidates.length > 0 ? (
            <Select
              size="sm"
              defaultValue=""
              aria-label="Assign a task to this cell"
              onChange={(event) => event.target.value && onAssign(event.target.value)}
              className="w-full max-w-52"
            >
              <option value="">Assign a task…</option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.title.slice(0, 60)}
                </option>
              ))}
            </Select>
          ) : (
            <p className="text-xs text-fg-subtle">Every task is already on the grid.</p>
          )}
        </div>
      </Shell>
    );
  }

  const ModeIcon = MODE_ICONS[task.mode];

  return (
    <Shell
      className={clsx(
        task.openGates > 0 && "border-warning-border",
        task.status === "failed" && "border-danger-border",
      )}
    >
      <div className="flex items-start gap-2 border-b border-line-subtle px-2.5 py-2">
        <div className="min-w-0 flex-1">
          <Link
            href={`/tasks/${task.id}`}
            className="block truncate text-[13px] font-medium hover:text-accent-text"
            title={task.title}
          >
            {task.title}
          </Link>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-fg-subtle">
            <Tooltip content={describeTask(task.harness, task.mode)}>
              <span className="flex shrink-0 items-center">
                <ModeIcon className="size-3" strokeWidth={1.5} />
              </span>
            </Tooltip>
            {repoName ? <span className="shrink-0 text-fg-muted">{repoName}</span> : null}
            <span className="truncate">{task.branch ?? task.mode}</span>
            {task.harness === "autofactory" ? <Badge tone="accent">chain</Badge> : null}
          </div>
        </div>
        <StatusBadge status={task.status} />
        <button
          type="button"
          aria-label="Remove from grid"
          onClick={() => onAssign(null)}
          className="text-fg-subtle hover:text-fg"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div
        ref={logRef}
        onScroll={(event) => {
          const node = event.currentTarget;
          pinnedToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed text-fg-muted"
      >
        {lines && lines.length > 0 ? (
          lines.map((line, index) => (
            <div key={index} className="truncate" title={line}>
              {line}
            </div>
          ))
        ) : (
          <p className="text-fg-subtle">
            {task.running ? "Waiting for the first event…" : "No activity in this session."}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-line-subtle px-2.5 py-2">
        {task.openGates > 0 ? (
          <Link
            href={`/tasks/${task.id}`}
            className="inline-flex h-6 items-center rounded bg-warning-bg px-2 text-[11px] font-medium text-warning-text"
          >
            {task.openGates} gate{task.openGates === 1 ? "" : "s"} — review
          </Link>
        ) : (
          <span className="truncate font-mono text-[11px] text-fg-subtle">{task.mode}</span>
        )}
        {task.running ? (
          <StopRunButton taskId={task.id} size="sm" variant="secondary" className="ml-auto" />
        ) : (
          <Link
            href={`/tasks/${task.id}`}
            className="ml-auto inline-flex h-7 items-center rounded-md border border-line bg-raised px-2 text-[13px] text-fg-muted hover:bg-active hover:text-fg"
          >
            Open
          </Link>
        )}
      </div>
    </Shell>
  );
}

function Shell({
  children,
  dashed,
  className,
}: {
  children: React.ReactNode;
  dashed?: boolean;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "flex min-h-0 flex-col overflow-hidden rounded-lg border",
        // An empty slot should recede rather than compete with a live one, so it
        // gets no fill and no shadow — just enough outline to read as a target.
        dashed ? "border-dashed border-line" : "border-line bg-surface",
        className,
      )}
    >
      {children}
    </div>
  );
}
