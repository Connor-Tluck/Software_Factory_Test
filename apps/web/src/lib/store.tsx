"use client";

/**
 * App-wide task and repo state.
 *
 * A single firehose subscription keeps every surface live. Command Center in
 * particular would otherwise need one connection per cell, and browsers cap
 * concurrent SSE connections per origin.
 */

import type { FactoryEvent, FactoryEventEnvelope, Repo, SetupStatus } from "@swf/contracts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, subscribeToEvents, type TaskSummary } from "./api";

interface StoreValue {
  tasks: TaskSummary[];
  repos: Repo[];
  setup?: SetupStatus;
  /** Undefined while the first load is in flight; set when the daemon is down. */
  daemonError?: string;
  loading: boolean;
  /** Recent one-line activity per task id, for at-a-glance surfaces. */
  activity: Record<string, string[]>;
  refresh: () => Promise<void>;
  refreshSetup: () => Promise<void>;
}

const StoreContext = createContext<StoreValue | undefined>(undefined);

/** Events that can change a task's status and therefore warrant a list refresh. */
const STATUS_EVENTS = new Set(["run.started", "run.finished", "gate.awaiting", "gate.resolved"]);

/** Per-task ring buffer depth. Enough to fill the tallest Command Center cell. */
const ACTIVITY_LIMIT = 40;
const LINE_LIMIT = 160;

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [setup, setSetup] = useState<SetupStatus>();
  const [daemonError, setDaemonError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [activity, setActivity] = useState<Record<string, string[]>>({});
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const refresh = useCallback(async () => {
    try {
      const [taskResult, repoResult] = await Promise.all([api.tasks(), api.repos()]);
      setTasks(taskResult.tasks);
      setRepos(repoResult.repos);
      setDaemonError(undefined);
    } catch (error) {
      setDaemonError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshSetup = useCallback(async () => {
    try {
      setSetup(await api.setup());
    } catch {
      // Readiness is advisory; a failure here is already covered by daemonError.
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshSetup();
  }, [refresh, refreshSetup]);

  // Coalesce bursts: a run emits many events per second and the list only needs
  // to reflect the settled state.
  const scheduleRefresh = useCallback(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => void refresh(), 250);
  }, [refresh]);

  useEffect(() => {
    // Activity accumulates in a ref and flushes on a timer. Rendering every
    // token delta across nine live cells is the one thing that would make this
    // surface feel slow.
    const buffers = new Map<string, { lines: string[]; partial?: string }>();
    let dirty = false;

    const push = (taskId: string, line: string, partial: boolean): void => {
      const buffer = buffers.get(taskId) ?? { lines: [] };
      buffers.set(taskId, buffer);

      if (partial) {
        // Deltas accumulate into the line they are streaming into, and the tail
        // is what is worth showing: it is where the cursor is.
        const accumulated = (buffer.partial ?? "") + line;
        const text = accumulated.replace(/\s+/g, " ").trimStart().slice(-LINE_LIMIT);
        if (!text) return;
        if (buffer.partial === undefined) buffer.lines.push(text);
        else buffer.lines[buffer.lines.length - 1] = text;
        buffer.partial = accumulated.slice(-LINE_LIMIT * 2);
      } else {
        const text = line.replace(/\s+/g, " ").trim().slice(0, LINE_LIMIT);
        if (!text) return;
        buffer.partial = undefined;
        buffer.lines.push(text);
      }
      if (buffer.lines.length > ACTIVITY_LIMIT) buffer.lines.splice(0, buffer.lines.length - ACTIVITY_LIMIT);
      dirty = true;
    };

    const unsubscribe = subscribeToEvents(undefined, (envelope: FactoryEventEnvelope) => {
      if (STATUS_EVENTS.has(envelope.event.type)) scheduleRefresh();
      const line = describe(envelope.event);
      if (line) push(envelope.taskId, line.text, line.partial);
    });

    const flush = setInterval(() => {
      if (!dirty) return;
      dirty = false;
      setActivity(Object.fromEntries([...buffers].map(([id, buffer]) => [id, [...buffer.lines]])));
    }, 250);

    return () => {
      unsubscribe();
      clearInterval(flush);
      clearTimeout(refreshTimer.current);
    };
  }, [scheduleRefresh]);

  const value = useMemo<StoreValue>(
    () => ({ tasks, repos, setup, daemonError, loading, activity, refresh, refreshSetup }),
    [tasks, repos, setup, daemonError, loading, activity, refresh, refreshSetup],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

/**
 * Collapse an event into one glanceable line. Deltas are marked partial so they
 * overwrite the line they are streaming into rather than appending.
 */
function describe(event: FactoryEvent): { text: string; partial: boolean } | undefined {
  switch (event.type) {
    case "run.started":
      return { text: `▸ run started · ${event.harness} · ${event.mode}`, partial: false };
    case "run.finished":
      return { text: `■ ${event.outcome}${event.summary ? ` · ${event.summary}` : ""}`, partial: false };
    case "step.started":
      return { text: `▸ ${event.title}`, partial: false };
    case "step.finished":
      return { text: `✓ ${event.title} · ${event.status}`, partial: false };
    case "message.delta":
      return { text: event.text, partial: true };
    case "message":
      return event.role === "assistant" ? { text: event.text, partial: false } : undefined;
    case "tool.call":
      return { text: `⚙ ${event.name}`, partial: false };
    case "gate.awaiting":
      return { text: `⏸ awaiting approval · ${event.node}`, partial: false };
    case "gate.resolved":
      return { text: event.approved ? "✓ approved" : "✗ denied", partial: false };
    case "diff.changed":
      return { text: `± ${event.files.length} file${event.files.length === 1 ? "" : "s"} changed`, partial: false };
    case "ld.resource":
      return { text: `◆ ${event.kind} ${event.key}`, partial: false };
    case "judge.score":
      return { text: `☆ ${event.judge} ${event.score}`, partial: false };
    case "error":
      return { text: `✗ ${event.message}`, partial: false };
    default:
      return undefined;
  }
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useStore must be used inside AppStoreProvider");
  return value;
}
