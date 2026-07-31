/**
 * Persistence. Uses Node's built-in `node:sqlite`, so the daemon has no native
 * build step.
 *
 * Tasks outlive the process: a restart reloads them, their transcripts, and
 * their Claude session ids, so work is never lost to closing the app.
 */

import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  FactoryEvent,
  FactoryEventEnvelope,
  Gate,
  HarnessKind,
  Repo,
  Run,
  RunMode,
  RunOutcome,
  Task,
  TaskStatus,
} from "@swf/contracts";
import { DB_PATH, ensureHome } from "./config.js";

let db: DatabaseSync | undefined;

export function getDb(): DatabaseSync {
  if (db) return db;
  ensureHome();
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(d: DatabaseSync): void {
  d.exec(`
    CREATE TABLE IF NOT EXISTS repos (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      slug TEXT,
      default_branch TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      mode TEXT NOT NULL,
      harness TEXT NOT NULL,
      status TEXT NOT NULL,
      branch TEXT,
      workspace_path TEXT,
      session_id TEXT,
      pr_number INTEGER,
      pr_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      harness TEXT NOT NULL,
      status TEXT NOT NULL,
      outcome TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      run_id TEXT,
      ts TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_task_seq ON events(task_id, seq);

    CREATE TABLE IF NOT EXISTS gates (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL,
      node TEXT NOT NULL,
      kind TEXT NOT NULL,
      risk REAL,
      detail TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      approved INTEGER
    );

    CREATE TABLE IF NOT EXISTS review_comments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      submitted INTEGER NOT NULL DEFAULT 0
    );
  `);
}

const now = (): string => new Date().toISOString();

// ----------------------------------------------------------------------------
// Row mapping
// ----------------------------------------------------------------------------

type Row = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v : String(v ?? ""));
const optStr = (v: unknown): string | undefined =>
  v === null || v === undefined ? undefined : String(v);
const optNum = (v: unknown): number | undefined =>
  v === null || v === undefined ? undefined : Number(v);

function toRepo(r: Row): Repo {
  return {
    id: str(r.id),
    name: str(r.name),
    path: str(r.path),
    slug: optStr(r.slug),
    defaultBranch: str(r.default_branch),
    createdAt: str(r.created_at),
  };
}

function toTask(r: Row): Task {
  return {
    id: str(r.id),
    repoId: str(r.repo_id),
    title: str(r.title),
    prompt: str(r.prompt),
    mode: str(r.mode) as RunMode,
    harness: str(r.harness) as HarnessKind,
    status: str(r.status) as TaskStatus,
    branch: optStr(r.branch),
    workspacePath: optStr(r.workspace_path),
    sessionId: optStr(r.session_id),
    prNumber: optNum(r.pr_number),
    prUrl: optStr(r.pr_url),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function toRun(r: Row): Run {
  return {
    id: str(r.id),
    taskId: str(r.task_id),
    harness: str(r.harness) as HarnessKind,
    status: str(r.status) as Run["status"],
    outcome: optStr(r.outcome) as RunOutcome | undefined,
    startedAt: str(r.started_at),
    finishedAt: optStr(r.finished_at),
  };
}

function toGate(r: Row): Gate {
  return {
    id: str(r.id),
    taskId: str(r.task_id),
    runId: str(r.run_id),
    node: str(r.node),
    kind: str(r.kind) as Gate["kind"],
    risk: optNum(r.risk),
    detail: optStr(r.detail),
    createdAt: str(r.created_at),
    resolvedAt: optStr(r.resolved_at),
    approved: r.approved === null || r.approved === undefined ? undefined : Boolean(r.approved),
  };
}

// ----------------------------------------------------------------------------
// Repos
// ----------------------------------------------------------------------------

export function listRepos(): Repo[] {
  return getDb().prepare("SELECT * FROM repos ORDER BY created_at DESC").all().map(toRepo as never);
}

export function getRepo(id: string): Repo | undefined {
  const row = getDb().prepare("SELECT * FROM repos WHERE id = ?").get(id) as Row | undefined;
  return row ? toRepo(row) : undefined;
}

export function getRepoByPath(path: string): Repo | undefined {
  const row = getDb().prepare("SELECT * FROM repos WHERE path = ?").get(path) as Row | undefined;
  return row ? toRepo(row) : undefined;
}

export function insertRepo(input: Omit<Repo, "id" | "createdAt">): Repo {
  const repo: Repo = { ...input, id: randomUUID(), createdAt: now() };
  getDb()
    .prepare(
      "INSERT INTO repos (id, name, path, slug, default_branch, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .run(repo.id, repo.name, repo.path, repo.slug ?? null, repo.defaultBranch, repo.createdAt);
  return repo;
}

export function deleteRepo(id: string): void {
  getDb().prepare("DELETE FROM repos WHERE id = ?").run(id);
}

// ----------------------------------------------------------------------------
// Tasks
// ----------------------------------------------------------------------------

export function listTasks(): Task[] {
  return getDb().prepare("SELECT * FROM tasks ORDER BY created_at DESC").all().map(toTask as never);
}

export function getTask(id: string): Task | undefined {
  const row = getDb().prepare("SELECT * FROM tasks WHERE id = ?").get(id) as Row | undefined;
  return row ? toTask(row) : undefined;
}

export function insertTask(
  input: Omit<Task, "id" | "createdAt" | "updatedAt" | "status"> & { status?: TaskStatus },
): Task {
  const ts = now();
  const task: Task = {
    ...input,
    status: input.status ?? "idle",
    id: randomUUID(),
    createdAt: ts,
    updatedAt: ts,
  };
  getDb()
    .prepare(
      `INSERT INTO tasks (id, repo_id, title, prompt, mode, harness, status, branch, workspace_path,
        session_id, pr_number, pr_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      task.id,
      task.repoId,
      task.title,
      task.prompt,
      task.mode,
      task.harness,
      task.status,
      task.branch ?? null,
      task.workspacePath ?? null,
      task.sessionId ?? null,
      task.prNumber ?? null,
      task.prUrl ?? null,
      task.createdAt,
      task.updatedAt,
    );
  return task;
}

const TASK_COLUMNS: Record<string, string> = {
  title: "title",
  status: "status",
  mode: "mode",
  branch: "branch",
  workspacePath: "workspace_path",
  sessionId: "session_id",
  prNumber: "pr_number",
  prUrl: "pr_url",
};

export function updateTask(id: string, patch: Partial<Task>): Task | undefined {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  for (const [key, column] of Object.entries(TASK_COLUMNS)) {
    if (!(key in patch)) continue;
    const value = patch[key as keyof Task];
    sets.push(`${column} = ?`);
    values.push(value === undefined ? null : (value as string | number));
  }
  if (sets.length === 0) return getTask(id);
  sets.push("updated_at = ?");
  values.push(now());
  getDb()
    .prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`)
    .run(...values, id);
  return getTask(id);
}

export function deleteTask(id: string): void {
  getDb().prepare("DELETE FROM tasks WHERE id = ?").run(id);
}

// ----------------------------------------------------------------------------
// Runs
// ----------------------------------------------------------------------------

export function insertRun(taskId: string, harness: HarnessKind): Run {
  const run: Run = {
    id: randomUUID(),
    taskId,
    harness,
    status: "running",
    startedAt: now(),
  };
  getDb()
    .prepare("INSERT INTO runs (id, task_id, harness, status, started_at) VALUES (?, ?, ?, ?, ?)")
    .run(run.id, run.taskId, run.harness, run.status, run.startedAt);
  return run;
}

export function finishRun(id: string, outcome: RunOutcome): void {
  getDb()
    .prepare("UPDATE runs SET status = 'finished', outcome = ?, finished_at = ? WHERE id = ?")
    .run(outcome, now(), id);
}

export function listRuns(taskId: string): Run[] {
  return getDb()
    .prepare("SELECT * FROM runs WHERE task_id = ? ORDER BY started_at ASC")
    .all(taskId)
    .map(toRun as never);
}

/**
 * Any run still marked `running` at boot belongs to a previous process and can
 * never resume, so it is reconciled to `error` rather than left to look live.
 */
export function reconcileOrphanedRuns(): number {
  const d = getDb();
  const orphans = d.prepare("SELECT id, task_id FROM runs WHERE status = 'running'").all() as Row[];
  for (const row of orphans) {
    const runId = str(row.id);
    const taskId = str(row.task_id);
    d.prepare("UPDATE runs SET status = 'finished', outcome = 'error', finished_at = ? WHERE id = ?").run(
      now(),
      runId,
    );
    d.prepare("UPDATE tasks SET status = 'failed', updated_at = ? WHERE id = ? AND status IN ('running','awaiting_approval')").run(
      now(),
      taskId,
    );
    // The row is only half the state. Clients decide whether a run is live by
    // replaying the event log, so an ending that exists only in `runs` leaves
    // every transcript stuck on "running" for good. Written straight to the log
    // rather than through the bus because nothing has subscribed yet at boot.
    appendEvent(taskId, runId, {
      type: "run.finished",
      runId,
      outcome: "error",
      summary: "The daemon restarted while this run was in progress.",
    });
  }
  d.prepare("UPDATE gates SET resolved_at = ?, approved = 0 WHERE resolved_at IS NULL").run(now());
  return orphans.length;
}

/**
 * Whether this task's event log ends mid-run: a `run.started` with no terminal
 * event after it. That is the only way to tell a genuinely live transcript from
 * one abandoned by a process that died before it could write an ending.
 */
export function transcriptLooksLive(taskId: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT json_extract(payload, '$.type') AS type FROM events
        WHERE task_id = ? AND json_extract(payload, '$.type') IN ('run.started', 'run.finished')
        ORDER BY seq DESC LIMIT 1`,
    )
    .get(taskId) as Row | undefined;
  return row !== undefined && str(row.type) === "run.started";
}

// ----------------------------------------------------------------------------
// Events
// ----------------------------------------------------------------------------

export function appendEvent(taskId: string, runId: string | undefined, event: FactoryEvent): FactoryEventEnvelope {
  const ts = now();
  const result = getDb()
    .prepare("INSERT INTO events (task_id, run_id, ts, payload) VALUES (?, ?, ?, ?)")
    .run(taskId, runId ?? null, ts, JSON.stringify(event));
  return { seq: Number(result.lastInsertRowid), taskId, runId, ts, event };
}

export function listEvents(taskId: string, fromSeq = 0): FactoryEventEnvelope[] {
  return (
    getDb()
      .prepare("SELECT * FROM events WHERE task_id = ? AND seq > ? ORDER BY seq ASC")
      .all(taskId, fromSeq) as Row[]
  ).map((r) => ({
    seq: Number(r.seq),
    taskId: str(r.task_id),
    runId: optStr(r.run_id),
    ts: str(r.ts),
    event: JSON.parse(str(r.payload)) as FactoryEvent,
  }));
}

// ----------------------------------------------------------------------------
// Gates
// ----------------------------------------------------------------------------

export function insertGate(input: Omit<Gate, "id" | "createdAt">): Gate {
  const gate: Gate = { ...input, id: randomUUID(), createdAt: now() };
  getDb()
    .prepare(
      "INSERT INTO gates (id, task_id, run_id, node, kind, risk, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      gate.id,
      gate.taskId,
      gate.runId,
      gate.node,
      gate.kind,
      gate.risk ?? null,
      gate.detail ?? null,
      gate.createdAt,
    );
  return gate;
}

export function resolveGateRow(id: string, approved: boolean): void {
  getDb()
    .prepare("UPDATE gates SET resolved_at = ?, approved = ? WHERE id = ?")
    .run(now(), approved ? 1 : 0, id);
}

export function listOpenGates(taskId: string): Gate[] {
  return getDb()
    .prepare("SELECT * FROM gates WHERE task_id = ? AND resolved_at IS NULL ORDER BY created_at ASC")
    .all(taskId)
    .map(toGate as never);
}

export function getGate(id: string): Gate | undefined {
  const row = getDb().prepare("SELECT * FROM gates WHERE id = ?").get(id) as Row | undefined;
  return row ? toGate(row) : undefined;
}

// ----------------------------------------------------------------------------
// Batched inline review comments
// ----------------------------------------------------------------------------

export interface PendingComment {
  id: string;
  taskId: string;
  path: string;
  startLine: number;
  endLine: number;
  text: string;
  createdAt: string;
}

export function insertComment(input: Omit<PendingComment, "id" | "createdAt">): PendingComment {
  const comment: PendingComment = { ...input, id: randomUUID(), createdAt: now() };
  getDb()
    .prepare(
      "INSERT INTO review_comments (id, task_id, path, start_line, end_line, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      comment.id,
      comment.taskId,
      comment.path,
      comment.startLine,
      comment.endLine,
      comment.text,
      comment.createdAt,
    );
  return comment;
}

export function listPendingComments(taskId: string): PendingComment[] {
  return (
    getDb()
      .prepare("SELECT * FROM review_comments WHERE task_id = ? AND submitted = 0 ORDER BY created_at ASC")
      .all(taskId) as Row[]
  ).map((r) => ({
    id: str(r.id),
    taskId: str(r.task_id),
    path: str(r.path),
    startLine: Number(r.start_line),
    endLine: Number(r.end_line),
    text: str(r.text),
    createdAt: str(r.created_at),
  }));
}

export function markCommentsSubmitted(ids: string[]): void {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => "?").join(", ");
  getDb()
    .prepare(`UPDATE review_comments SET submitted = 1 WHERE id IN (${placeholders})`)
    .run(...ids);
}

export function deleteComment(id: string): void {
  getDb().prepare("DELETE FROM review_comments WHERE id = ?").run(id);
}
