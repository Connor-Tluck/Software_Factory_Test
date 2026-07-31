/**
 * Domain models shared by the daemon and the web client.
 *
 * The daemon owns persistence; the web app only ever sees these shapes over
 * HTTP. Nothing here may import Node built-ins — `apps/web` compiles it for the
 * browser too.
 */

/** Where an agent physically runs. Mirrors the three PostHog Desktop modes. */
export type RunMode = "local" | "worktree" | "cloud";

/**
 * Which execution engine drives a task.
 *  - `claude`      — open-ended work via the Claude Agent SDK.
 *  - `autofactory` — the governed six-agent LaunchDarkly chain (graph walk).
 */
export type HarnessKind = "claude" | "autofactory";

export type TaskStatus =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "stopped";

/** Terminal disposition of a single run. */
export type RunOutcome =
  | "approved"
  | "rejected"
  | "stalled"
  | "gated"
  | "completed"
  | "error"
  | "stopped";

export interface Repo {
  id: string;
  /** Display name, defaults to the directory basename. */
  name: string;
  /** Absolute path to the git work tree. */
  path: string;
  /** `owner/name` parsed from the origin remote, when there is one. */
  slug?: string;
  /**
   * Browsable URL for the origin remote. Derived per request rather than stored,
   * so it follows a remote that gets changed after the repo was added.
   */
  webUrl?: string;
  defaultBranch: string;
  createdAt: string;
}

export interface Task {
  id: string;
  repoId: string;
  title: string;
  prompt: string;
  mode: RunMode;
  harness: HarnessKind;
  status: TaskStatus;
  /** Branch the task works on. Equal to the repo's current branch in `local` mode. */
  branch?: string;
  /** Absolute path the agent runs in — the repo itself, or a dedicated worktree. */
  workspacePath?: string;
  /**
   * Claude Agent SDK session id, captured from the `system`/`init` message.
   * This is what makes follow-ups (including inline diff comments) resume the
   * existing conversation instead of starting a cold one.
   */
  sessionId?: string;
  prNumber?: number;
  prUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Run {
  id: string;
  taskId: string;
  harness: HarnessKind;
  status: "running" | "finished";
  outcome?: RunOutcome;
  startedAt: string;
  finishedAt?: string;
}

/** A pending human decision that is blocking a run. */
export interface Gate {
  id: string;
  taskId: string;
  runId: string;
  /** Agent node key (autofactory) or tool name (claude). */
  node: string;
  kind: "approval" | "tool";
  /** The research planner's numeric risk score, when the gate is risk-conditional. */
  risk?: number;
  detail?: string;
  createdAt: string;
  resolvedAt?: string;
  approved?: boolean;
}

// ----------------------------------------------------------------------------
// Diffs
// ----------------------------------------------------------------------------

/** What the diff panel is looking at. */
export type DiffSource = "local" | "branch" | "pr";

export type FileChangeKind = "added" | "modified" | "deleted" | "renamed";

export interface DiffLine {
  kind: "context" | "add" | "del";
  /** Line number in the pre-image, absent for added lines. */
  oldLine?: number;
  /** Line number in the post-image, absent for deleted lines. */
  newLine?: number;
  content: string;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  /** Previous path, set when `kind` is `renamed`. */
  oldPath?: string;
  kind: FileChangeKind;
  additions: number;
  deletions: number;
  staged: boolean;
  binary: boolean;
  /**
   * True for lock files, minified bundles, `dist/`, snapshots, and very large
   * diffs. The UI collapses these until the user asks for them.
   */
  generated: boolean;
  hunks: DiffHunk[];
}

export interface DiffSummary {
  source: DiffSource;
  files: FileDiff[];
  additions: number;
  deletions: number;
}

// ----------------------------------------------------------------------------
// Setup / readiness
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// Shipping
// ----------------------------------------------------------------------------

export interface PrSummary {
  number: number;
  url: string;
  state?: string;
  draft?: boolean;
  headRef?: string;
  baseRef?: string;
  headSha?: string;
  labels?: string[];
}

/** An inline review comment on the pull request, as GitHub sees it. */
export interface PrComment {
  id: number;
  path: string;
  line?: number;
  startLine?: number;
  body: string;
  author: string;
  createdAt: string;
  url: string;
  diffHunk?: string;
  inReplyToId?: number;
  /** True when the line the comment was written against is gone from the diff. */
  resolved: boolean;
}

export interface CloudJob {
  name: string;
  status: string;
  conclusion?: string;
  url: string;
  steps: { name: string; status: string; conclusion?: string }[];
}

/**
 * State of the AutoFactory GitHub Action run for a task's branch. The action is
 * pull-request triggered, so a cloud handoff is "push, open the PR, follow the
 * run it starts" rather than a synthetic dispatch.
 */
export interface CloudRunStatus {
  runId: number;
  name: string;
  status: string;
  conclusion?: string;
  url: string;
  jobs: CloudJob[];
  checks: { name: string; status: string; conclusion?: string; url?: string; summary?: string }[];
}

export interface ShipStatus {
  /** False when the repo has no origin remote, so nothing can be pushed. */
  shippable: boolean;
  reason?: string;
  slug?: string;
  branch?: string;
  base?: string;
  /** Files changed but not yet committed. */
  uncommitted: number;
  pushed: boolean;
  pr?: PrSummary;
  templatePath?: string;
  hasGitHubAuth: boolean;
}

export interface CredentialStatus {
  key: string;
  label: string;
  description: string;
  present: boolean;
  /** Whether the chain refuses to run without it. */
  required: boolean;
}

export interface SetupStatus {
  /** True when every required credential is present and both projects resolve. */
  ready: boolean;
  credentials: CredentialStatus[];
  factoryProject?: { key: string; name: string; reachable: boolean };
  appProject?: { key: string; name: string; reachable: boolean };
  graph?: { key: string; found: boolean; nodeCount: number };
  /**
   * Set when the LaunchDarkly project was provisioned from a different version
   * of the AutoFactory config than this checkout carries (the `[cfg:…]` stamp).
   */
  configDrift?: string;
  problems: string[];
}
