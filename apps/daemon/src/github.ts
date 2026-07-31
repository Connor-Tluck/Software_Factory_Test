/**
 * The GitHub surface the app needs: open a pull request, read its inline review
 * comments, reply to them, and follow the AutoFactory workflow run it triggers.
 *
 * Auth prefers `GITHUB_TOKEN`, then falls back to whatever `gh` is already
 * authenticated as. Most developers with a checkout have gh set up, and asking
 * them to mint a second token to do something their CLI can already do is the
 * kind of setup friction this app exists to remove.
 */

import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

const API = "https://api.github.com";

/** Candidate template locations, in the order GitHub itself resolves them. */
const TEMPLATE_PATHS = [
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/pull_request_template.md",
  "PULL_REQUEST_TEMPLATE.md",
  "pull_request_template.md",
  "docs/PULL_REQUEST_TEMPLATE.md",
  "docs/pull_request_template.md",
];

let cachedToken: string | undefined;
let cachedTokenAt = 0;
const TOKEN_TTL_MS = 60_000;

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function githubToken(): Promise<string | undefined> {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (cachedToken && Date.now() - cachedTokenAt < TOKEN_TTL_MS) return cachedToken;
  try {
    const { stdout } = await exec("gh", ["auth", "token"]);
    cachedToken = stdout.trim() || undefined;
    cachedTokenAt = Date.now();
    return cachedToken;
  } catch {
    return undefined;
  }
}

async function ghFetch<T>(path: string, init?: RequestInit & { body?: string }): Promise<T> {
  const token = await githubToken();
  if (!token) {
    throw new GitHubError(
      "No GitHub credentials. Set GITHUB_TOKEN in Setup, or run `gh auth login`.",
      401,
    );
  }
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 400);
    try {
      const parsed = JSON.parse(text) as { message?: string; errors?: { message?: string }[] };
      detail = [parsed.message, ...(parsed.errors ?? []).map((e) => e.message)].filter(Boolean).join(" — ");
    } catch {
      // Non-JSON error bodies are rare; the raw text is the best we have.
    }
    throw new GitHubError(`GitHub ${init?.method ?? "GET"} ${path} failed (${response.status}): ${detail}`, response.status);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

/**
 * Read the repository's pull request template.
 *
 * Honoring this matters more than it looks: teams encode their release checklist
 * here, and a PR opened by an agent that ignores it reads as machine spam and
 * gets treated as such.
 */
export function readPrTemplate(root: string): { path: string; body: string } | undefined {
  for (const candidate of TEMPLATE_PATHS) {
    const full = join(root, candidate);
    if (!existsSync(full)) continue;
    const body = readFileSync(full, "utf8").trim();
    if (body) return { path: candidate, body };
  }
  return undefined;
}

export interface PullRequestRef {
  number: number;
  url: string;
  headSha?: string;
  headRef?: string;
  baseRef?: string;
  state?: string;
  draft?: boolean;
  labels?: string[];
}

interface RawPullRequest {
  number: number;
  html_url: string;
  state: string;
  draft: boolean;
  head: { sha: string; ref: string };
  base: { ref: string };
  labels?: { name: string }[];
}

const toRef = (raw: RawPullRequest): PullRequestRef => ({
  number: raw.number,
  url: raw.html_url,
  headSha: raw.head.sha,
  headRef: raw.head.ref,
  baseRef: raw.base.ref,
  state: raw.state,
  draft: raw.draft,
  labels: raw.labels?.map((label) => label.name),
});

export async function createPullRequest(
  slug: string,
  input: { head: string; base: string; title: string; body: string; draft: boolean },
): Promise<PullRequestRef> {
  const raw = await ghFetch<RawPullRequest>(`/repos/${slug}/pulls`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return toRef(raw);
}

export async function getPullRequest(slug: string, number: number): Promise<PullRequestRef> {
  return toRef(await ghFetch<RawPullRequest>(`/repos/${slug}/pulls/${number}`));
}

/** Find an open PR for a branch, so shipping twice updates rather than duplicates. */
export async function findPullRequestForBranch(
  slug: string,
  branch: string,
): Promise<PullRequestRef | undefined> {
  const owner = slug.split("/")[0];
  const raw = await ghFetch<RawPullRequest[]>(
    `/repos/${slug}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=1`,
  );
  return raw[0] ? toRef(raw[0]) : undefined;
}

export interface PrReviewComment {
  id: number;
  path: string;
  /** Line in the head commit. Null on comments whose line no longer exists. */
  line?: number;
  startLine?: number;
  body: string;
  author: string;
  createdAt: string;
  url: string;
  diffHunk?: string;
  /** Set when this comment is itself a reply. */
  inReplyToId?: number;
  resolved: boolean;
}

interface RawReviewComment {
  id: number;
  path: string;
  line: number | null;
  original_line: number | null;
  start_line: number | null;
  body: string;
  user: { login: string } | null;
  created_at: string;
  html_url: string;
  diff_hunk?: string;
  in_reply_to_id?: number;
  position: number | null;
}

/**
 * Inline review comments on a PR.
 *
 * `position: null` means the comment is outdated — the line it was written
 * against no longer exists in the diff — which is worth surfacing rather than
 * hiding, since it usually means the agent already changed that code.
 */
export async function listReviewComments(slug: string, number: number): Promise<PrReviewComment[]> {
  const raw = await ghFetch<RawReviewComment[]>(`/repos/${slug}/pulls/${number}/comments?per_page=100`);
  return raw.map((comment) => ({
    id: comment.id,
    path: comment.path,
    line: comment.line ?? comment.original_line ?? undefined,
    startLine: comment.start_line ?? undefined,
    body: comment.body,
    author: comment.user?.login ?? "unknown",
    createdAt: comment.created_at,
    url: comment.html_url,
    diffHunk: comment.diff_hunk,
    inReplyToId: comment.in_reply_to_id,
    resolved: comment.position === null,
  }));
}

export async function replyToReviewComment(
  slug: string,
  number: number,
  commentId: number,
  body: string,
): Promise<void> {
  await ghFetch(`/repos/${slug}/pulls/${number}/comments/${commentId}/replies`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

export async function addLabels(slug: string, number: number, labels: string[]): Promise<void> {
  await ghFetch(`/repos/${slug}/issues/${number}/labels`, {
    method: "POST",
    body: JSON.stringify({ labels }),
  });
}

export interface WorkflowRunStatus {
  id: number;
  name: string;
  status: string;
  conclusion?: string;
  url: string;
  headSha: string;
  updatedAt: string;
}

interface RawWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  head_sha: string;
  updated_at: string;
}

/** Workflow runs for a head SHA, newest first. */
export async function listWorkflowRuns(slug: string, headSha: string): Promise<WorkflowRunStatus[]> {
  const raw = await ghFetch<{ workflow_runs: RawWorkflowRun[] }>(
    `/repos/${slug}/actions/runs?head_sha=${headSha}&per_page=20`,
  );
  return raw.workflow_runs.map((run) => ({
    id: run.id,
    name: run.name,
    status: run.status,
    conclusion: run.conclusion ?? undefined,
    url: run.html_url,
    headSha: run.head_sha,
    updatedAt: run.updated_at,
  }));
}

export interface WorkflowJobStep {
  name: string;
  status: string;
  conclusion?: string;
}

export interface WorkflowJob {
  id: number;
  name: string;
  status: string;
  conclusion?: string;
  url: string;
  steps: WorkflowJobStep[];
}

export async function listWorkflowJobs(slug: string, runId: number): Promise<WorkflowJob[]> {
  const raw = await ghFetch<{
    jobs: {
      id: number;
      name: string;
      status: string;
      conclusion: string | null;
      html_url: string;
      steps?: { name: string; status: string; conclusion: string | null }[];
    }[];
  }>(`/repos/${slug}/actions/runs/${runId}/jobs?per_page=50`);
  return raw.jobs.map((job) => ({
    id: job.id,
    name: job.name,
    status: job.status,
    conclusion: job.conclusion ?? undefined,
    url: job.html_url,
    steps: (job.steps ?? []).map((step) => ({
      name: step.name,
      status: step.status,
      conclusion: step.conclusion ?? undefined,
    })),
  }));
}

/**
 * Check runs for a ref. The AutoFactory action posts its approval gate as a
 * check run, so this is how a cloud run signals that it is waiting on a human.
 */
export async function listCheckRuns(
  slug: string,
  ref: string,
): Promise<{ name: string; status: string; conclusion?: string; url?: string; summary?: string }[]> {
  const raw = await ghFetch<{
    check_runs: {
      name: string;
      status: string;
      conclusion: string | null;
      html_url: string | null;
      output?: { summary?: string | null };
    }[];
  }>(`/repos/${slug}/commits/${ref}/check-runs?per_page=50`);
  return raw.check_runs.map((check) => ({
    name: check.name,
    status: check.status,
    conclusion: check.conclusion ?? undefined,
    url: check.html_url ?? undefined,
    summary: check.output?.summary ?? undefined,
  }));
}
