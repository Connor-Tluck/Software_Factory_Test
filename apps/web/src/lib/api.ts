"use client";

/**
 * Browser-side daemon client. Everything is relative to the proxy, so the token
 * stays on the Next.js server.
 */

import type {
  CloudRunStatus,
  ControlPlaneStatus,
  DiffSummary,
  FactoryEventEnvelope,
  Gate,
  PrComment,
  Repo,
  Run,
  SetupStatus,
  ShipStatus,
  Task,
} from "@swf/contracts";

const BASE = "/api/daemon";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string });
  if (!response.ok) throw new ApiError(parsed.error ?? `Request failed (${response.status})`, response.status);
  return parsed;
}

const post = <T>(path: string, body?: unknown): Promise<T> =>
  request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });

export type TaskSummary = Task & { running: boolean; openGates: number };

export const api = {
  setup: () => request<SetupStatus>("/setup/status"),
  controlPlane: () => request<ControlPlaneStatus>("/control-plane"),
  provisionControlPlane: () =>
    post<{ created: string[]; existing: string[]; status: ControlPlaneStatus }>("/control-plane/provision"),
  saveCredentials: (values: Record<string, string>) =>
    post<{ applied: string[]; status: SetupStatus }>("/setup/credentials", { values }),
  bootstrap: () => post<{ started: true }>("/setup/bootstrap"),
  setupLog: () => request<{ events: FactoryEventEnvelope[] }>("/setup/log"),

  repos: () => request<{ repos: Repo[] }>("/repos"),
  addRepo: (path: string, name?: string) => post<{ repo: Repo }>("/repos", { path, name }),
  removeRepo: (id: string) => request<{ ok: true }>(`/repos/${id}`, { method: "DELETE" }),
  repoState: (id: string) =>
    request<{ branch?: string; defaultBranch: string; dirty: boolean }>(`/repos/${id}/state`),

  tasks: () => request<{ tasks: TaskSummary[] }>("/tasks"),
  task: (id: string) =>
    request<{ task: Task; repo?: Repo; runs: Run[]; gates: Gate[]; running: boolean }>(`/tasks/${id}`),
  createTask: (input: {
    repoId: string;
    prompt: string;
    title?: string;
    mode?: Task["mode"];
    harness?: Task["harness"];
    start?: boolean;
  }) => post<{ task: Task }>("/tasks", input),
  startTask: (id: string) => post<{ runId: string }>(`/tasks/${id}/start`),
  /**
   * `stopped` means a live run was aborted. `reconciled` means there was none and
   * the daemon instead closed out a run it had lost track of — which is what the
   * press meant if the client was still showing that run as live.
   */
  stopTask: (id: string) => post<{ stopped: boolean; reconciled: boolean }>(`/tasks/${id}/stop`),
  stopAll: () => post<{ stopped: number }>("/runs/stop-all"),
  deleteTask: (id: string) => request<{ ok: true }>(`/tasks/${id}`, { method: "DELETE" }),
  handoff: (id: string, mode: Task["mode"]) => post<{ task: Task }>(`/tasks/${id}/handoff`, { mode }),
  followUp: (id: string, text: string, anchor?: { path: string; startLine: number; endLine: number }) =>
    post<{ runId: string }>(`/tasks/${id}/messages`, { text, anchor }),

  transcript: (id: string, fromSeq = 0) =>
    request<{ events: FactoryEventEnvelope[] }>(`/tasks/${id}/transcript?fromSeq=${fromSeq}`),

  diff: (id: string, source?: DiffSummary["source"]) =>
    request<DiffSummary>(`/tasks/${id}/diff${source ? `?source=${source}` : ""}`),
  stage: (id: string, paths: string[]) => post<{ ok: true }>(`/tasks/${id}/diff/stage`, { paths }),
  unstage: (id: string, paths: string[]) => post<{ ok: true }>(`/tasks/${id}/diff/unstage`, { paths }),
  discard: (id: string, paths: string[]) => post<{ ok: true }>(`/tasks/${id}/diff/discard`, { paths }),
  revertHunk: (id: string, path: string, hunkIndex: number) =>
    post<{ ok: true }>(`/tasks/${id}/diff/revert-hunk`, { path, hunkIndex }),

  comments: (id: string) =>
    request<{ comments: { id: string; path: string; startLine: number; endLine: number; text: string }[] }>(
      `/tasks/${id}/comments`,
    ),
  addComment: (id: string, anchor: { path: string; startLine: number; endLine: number }, text: string) =>
    post<{ comment: unknown }>(`/tasks/${id}/comments`, { text, anchor }),
  deleteComment: (id: string, commentId: string) =>
    request<{ ok: true }>(`/tasks/${id}/comments/${commentId}`, { method: "DELETE" }),
  submitReview: (id: string) => post<{ runId: string }>(`/tasks/${id}/review`),

  resolveGate: (gateId: string, approved: boolean) => post<{ ok: true }>(`/gates/${gateId}`, { approved }),

  shipStatus: (id: string) => request<ShipStatus>(`/tasks/${id}/ship`),
  createPr: (id: string, input?: { title?: string; body?: string; draft?: boolean }) =>
    post<{ url: string; number: number }>(`/tasks/${id}/pr`, input ?? {}),
  prComments: (id: string) => request<{ comments: PrComment[] }>(`/tasks/${id}/pr/comments`),
  prCommentAction: (id: string, commentId: number, action: "reply" | "fix" | "ask", text?: string) =>
    post<{ ok?: true; runId?: string }>(`/tasks/${id}/pr/comments`, { commentId, action, text }),
  dispatchCloud: (id: string) => post<{ url?: string; message: string }>(`/tasks/${id}/cloud`),
  cloudStatus: (id: string) => request<{ status: CloudRunStatus | null }>(`/tasks/${id}/cloud`),
};

/**
 * Subscribe to a task's event stream, or to every task when `taskId` is omitted.
 * `fromSeq` makes a reconnect resume rather than replay.
 */
export function subscribeToEvents(
  taskId: string | undefined,
  onEvent: (envelope: FactoryEventEnvelope) => void,
  fromSeq = 0,
): () => void {
  const path = taskId ? `${BASE}/tasks/${taskId}/events?fromSeq=${fromSeq}` : `${BASE}/events`;
  return subscribeToPath(path, onEvent);
}

/** Provisioning progress, which streams on a system channel rather than a task. */
export function subscribeToSetupEvents(
  onEvent: (envelope: FactoryEventEnvelope) => void,
  fromSeq = 0,
): () => void {
  return subscribeToPath(`${BASE}/setup/events?fromSeq=${fromSeq}`, onEvent);
}

function subscribeToPath(path: string, onEvent: (envelope: FactoryEventEnvelope) => void): () => void {
  const source = new EventSource(path);
  source.addEventListener("factory", (message) => {
    try {
      onEvent(JSON.parse((message as MessageEvent<string>).data) as FactoryEventEnvelope);
    } catch {
      // A malformed frame is not worth tearing the stream down over.
    }
  });
  return () => source.close();
}
