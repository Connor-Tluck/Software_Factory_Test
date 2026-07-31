/**
 * Shipping: commit, push, open the pull request, and follow the AutoFactory
 * GitHub Action that the pull request triggers.
 *
 * The action is `pull_request`-triggered by design, so a cloud handoff is not a
 * synthetic dispatch — it is "get the branch onto GitHub as a PR, then stream
 * back the run that starts". That is a genuine cloud run of the same pipeline,
 * with no new infrastructure, and it is the only path where the Cursor and Vega
 * providers are available at all.
 */

import { createPrSchema, prCommentActionSchema, type CloudRunStatus, type PrSummary, type ShipStatus, type Task } from "@swf/contracts";
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { bus } from "../bus.js";
import {
  commitAll,
  currentBranch,
  defaultBranch,
  git,
  headSha,
  hasUpstream,
  pushBranch,
  githubSlug,
  repoSlug,
} from "../git.js";
import {
  GitHubError,
  addLabels,
  createPullRequest,
  findPullRequestForBranch,
  getPullRequest,
  githubToken,
  listCheckRuns,
  listReviewComments,
  listWorkflowJobs,
  listWorkflowRuns,
  readPrTemplate,
  replyToReviewComment,
} from "../github.js";
import { isRunning, startRun } from "../runner.js";
import { getRepo, getTask, updateTask } from "../store.js";

/** How long to follow a cloud run before letting go, and how often to look. */
const CLOUD_POLL_MS = 6_000;
const CLOUD_TIMEOUT_MS = 30 * 60_000;
/** The label the action's optional gate looks for. */
const AUTOFACTORY_LABEL = "autofactory";

function requireTask(id: string): Task {
  const task = getTask(id);
  if (!task) throw new HTTPException(404, { message: "Unknown task." });
  return task;
}

function workspaceOf(task: Task): string {
  const path = task.workspacePath ?? getRepo(task.repoId)?.path;
  if (!path) throw new HTTPException(409, { message: "Task has no workspace yet — start it first." });
  return path;
}

async function uncommittedCount(dir: string): Promise<number> {
  const status = await git(dir, ["status", "--porcelain"]);
  return status ? status.split("\n").filter(Boolean).length : 0;
}

/**
 * Compose the PR body.
 *
 * The template is emitted verbatim above our summary rather than being filled
 * in: guessing answers to a team's checklist is worse than leaving it visibly
 * unanswered for the author to complete.
 */
function composeBody(task: Task, template?: { path: string; body: string }): string {
  const summary = [
    task.prompt.trim(),
    "",
    "---",
    `Opened from the LaunchDarkly Software Factory · \`${task.harness === "autofactory" ? "AutoFactory chain" : "agent"}\` · \`${task.mode}\``,
  ].join("\n");
  return template ? `${template.body}\n\n---\n\n${summary}` : summary;
}

/** Everything the Ship UI needs to decide what to offer. */
async function readShipStatus(task: Task): Promise<ShipStatus> {
  const repo = getRepo(task.repoId);
  const dir = task.workspacePath ?? repo?.path;
  if (!dir) return { shippable: false, reason: "Task has no workspace yet.", uncommitted: 0, pushed: false, hasGitHubAuth: false };

  const slug = await githubSlug(dir);
  const branch = task.branch ?? (await currentBranch(dir));
  const base = repo?.defaultBranch ?? (await defaultBranch(dir));
  const hasAuth = Boolean(await githubToken());
  const template = readPrTemplate(dir);

  const status: ShipStatus = {
    shippable: Boolean(slug) && Boolean(branch),
    slug,
    branch,
    base,
    uncommitted: await uncommittedCount(dir),
    pushed: branch ? await hasUpstream(dir, branch) : false,
    templatePath: template?.path,
    hasGitHubAuth: hasAuth,
  };
  if (!slug) {
    // Distinguish "nowhere to push" from "somewhere we cannot open a PR": local
    // and worktree runs are perfectly fine on a GitLab or Bitbucket repo, and
    // only this last step is GitHub-specific.
    const origin = await repoSlug(dir);
    status.reason = origin
      ? `Origin (${origin}) is not on GitHub, so pull requests and cloud runs are unavailable. Local and worktree runs work normally.`
      : "This repo has no origin remote, so there is nowhere to push.";
  } else if (!branch) status.reason = "Could not determine the branch to push.";
  else if (branch === base) {
    status.reason = `You are on ${base}. Shipping will move these changes onto a new branch first.`;
  }

  if (slug && task.prNumber && hasAuth) {
    try {
      status.pr = await getPullRequest(slug, task.prNumber);
    } catch {
      // A deleted or inaccessible PR should not break the whole status read.
    }
  }
  return status;
}

/**
 * Get the branch onto the remote, ready for a pull request.
 *
 * Local-mode tasks often sit on the default branch, which must not be pushed to
 * directly, so the changes move onto a task branch first. Exported for tests:
 * this is the part that mutates a developer's repo, and it is worth pinning
 * down against a real remote rather than only exercising it through GitHub.
 */
export async function prepareBranch(
  dir: string,
  options: { taskId: string; branch?: string; base: string; message: string },
  log: (message: string) => void = () => {},
): Promise<{ branch: string; committed: boolean }> {
  let branch = options.branch ?? (await currentBranch(dir));
  if (!branch) throw new HTTPException(409, { message: "Could not determine the current branch." });

  if (branch === options.base) {
    branch = `swf/${options.taskId.slice(0, 8)}`;
    log(`Moving changes onto ${branch} — pushing straight to ${options.base} is not something this app will do.`);
    await git(dir, ["checkout", "-b", branch]);
  }

  const committed = (await uncommittedCount(dir)) > 0;
  if (committed) {
    log("Committing the working tree.");
    await commitAll(dir, options.message);
  }

  log(`Pushing ${branch}.`);
  await pushBranch(dir, branch);
  return { branch, committed };
}

/**
 * Get the task's work onto GitHub as a pull request. Reuses an open PR for the
 * branch when there is one, so shipping twice updates rather than failing.
 */
async function shipTask(
  task: Task,
  options: { title?: string; body?: string; draft: boolean },
): Promise<{ pr: PrSummary; branch: string; slug: string }> {
  const repo = getRepo(task.repoId);
  const dir = workspaceOf(task);
  const slug = await githubSlug(dir);
  if (!slug) throw new HTTPException(400, { message: "This repo has no GitHub origin remote." });

  const base = repo?.defaultBranch ?? (await defaultBranch(dir));
  const emit = (message: string): void => {
    bus.emit(task.id, undefined, { type: "log", level: "info", message });
  };

  const { branch } = await prepareBranch(
    dir,
    {
      taskId: task.id,
      branch: task.branch,
      base,
      message: options.title?.trim() || task.title,
    },
    emit,
  );
  if (branch !== task.branch) updateTask(task.id, { branch });

  const existing = await findPullRequestForBranch(slug, branch);
  if (existing) {
    emit(`Updated existing pull request #${existing.number}.`);
    updateTask(task.id, { prNumber: existing.number, prUrl: existing.url });
    return { pr: existing, branch, slug };
  }

  const template = readPrTemplate(dir);
  if (template) emit(`Using ${template.path} for the pull request body.`);
  const pr = await createPullRequest(slug, {
    head: branch,
    base,
    title: options.title?.trim() || task.title,
    body: options.body?.trim() || composeBody(task, template),
    draft: options.draft,
  });
  emit(`Opened pull request #${pr.number}: ${pr.url}`);
  updateTask(task.id, { prNumber: pr.number, prUrl: pr.url });
  return { pr, branch, slug };
}

/** Tasks currently being followed in the cloud, so we never double-poll one. */
const following = new Set<string>();

/**
 * Follow the workflow run for a head SHA and project it onto the same event
 * stream a local run produces: one `step` per job step, `gate.awaiting`-shaped
 * logging for the action's approval check, and a `run.finished` at the end.
 */
async function followCloudRun(task: Task, slug: string, sha: string): Promise<void> {
  if (following.has(task.id)) return;
  following.add(task.id);

  const emit = (message: string, level: "info" | "warn" | "error" = "info"): void => {
    bus.emit(task.id, undefined, { type: "log", level, message });
  };
  const started = Date.now();
  const seenSteps = new Map<string, string>();
  let index = 0;

  try {
    let runId: number | undefined;
    while (Date.now() - started < CLOUD_TIMEOUT_MS) {
      const runs = await listWorkflowRuns(slug, sha);
      const run = runs.find((candidate) => /auto.?factory/i.test(candidate.name)) ?? runs[0];

      if (!run) {
        emit("Waiting for GitHub to start a workflow run for this commit…");
        await new Promise((resolve) => setTimeout(resolve, CLOUD_POLL_MS));
        continue;
      }
      if (run.id !== runId) {
        runId = run.id;
        emit(`Following '${run.name}' — ${run.url}`);
      }

      for (const job of await listWorkflowJobs(slug, run.id)) {
        for (const step of job.steps) {
          const key = `${job.name}/${step.name}`;
          const state = step.conclusion ?? step.status;
          if (seenSteps.get(key) === state) continue;
          const previous = seenSteps.get(key);
          seenSteps.set(key, state);

          if (!previous) {
            bus.emit(task.id, undefined, {
              type: "step.started",
              key,
              index: index++,
              title: step.name,
            });
          }
          if (step.status === "completed") {
            bus.emit(task.id, undefined, {
              type: "step.finished",
              key,
              index: index - 1,
              title: step.name,
              status: step.conclusion ?? "completed",
            });
          }
        }
      }

      // The action posts its approval gate as a check run, so a cloud run that
      // is waiting on a human shows up here rather than in the job steps.
      for (const check of await listCheckRuns(slug, sha)) {
        if (check.status === "completed" && check.conclusion === "action_required") {
          emit(`${check.name} needs a decision on GitHub: ${check.url ?? ""} ${check.summary ?? ""}`.trim(), "warn");
        }
      }

      if (run.status === "completed") {
        const outcome = run.conclusion === "success" ? "completed" : run.conclusion === "cancelled" ? "stopped" : "error";
        emit(`Workflow ${run.conclusion ?? "finished"} — ${run.url}`, outcome === "error" ? "error" : "info");
        bus.emit(task.id, undefined, {
          type: "run.finished",
          runId: String(run.id),
          outcome,
          summary: `GitHub Actions: ${run.conclusion ?? "finished"}`,
        });
        updateTask(task.id, { status: outcome === "completed" ? "completed" : outcome === "stopped" ? "stopped" : "failed" });
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, CLOUD_POLL_MS));
    }
    emit("Stopped following this run after 30 minutes. It may still be going on GitHub.", "warn");
  } catch (error) {
    emit(error instanceof Error ? error.message : String(error), "error");
  } finally {
    following.delete(task.id);
  }
}

export function registerShipRoutes(app: Hono): void {
  app.get("/tasks/:id/ship", async (c) => c.json(await readShipStatus(requireTask(c.req.param("id")))));

  app.post("/tasks/:id/pr", async (c) => {
    const task = requireTask(c.req.param("id"));
    if (isRunning(task.id)) throw new HTTPException(409, { message: "Stop the run before opening a pull request." });
    const input = createPrSchema.parse(await c.req.json().catch(() => ({})));
    const { pr } = await shipTask(task, input);
    return c.json({ number: pr.number, url: pr.url });
  });

  /** Inline review comments on the PR, for the diff panel to anchor. */
  app.get("/tasks/:id/pr/comments", async (c) => {
    const task = requireTask(c.req.param("id"));
    if (!task.prNumber) return c.json({ comments: [] });
    const slug = await githubSlug(workspaceOf(task));
    if (!slug) return c.json({ comments: [] });
    return c.json({ comments: await listReviewComments(slug, task.prNumber) });
  });

  /**
   * Act on a review comment.
   *
   * `reply` posts back to GitHub. `fix` and `ask` resume the agent session with
   * the comment and its diff hunk as context — the reviewer's words reach the
   * agent that wrote the code, which is the whole point of doing review here
   * rather than in the GitHub UI.
   */
  app.post("/tasks/:id/pr/comments", async (c) => {
    const task = requireTask(c.req.param("id"));
    if (!task.prNumber) throw new HTTPException(409, { message: "This task has no pull request yet." });
    const { commentId, action, text } = prCommentActionSchema.parse(await c.req.json());
    const slug = await githubSlug(workspaceOf(task));
    if (!slug) throw new HTTPException(400, { message: "This repo has no GitHub origin remote." });

    const comments = await listReviewComments(slug, task.prNumber);
    const comment = comments.find((candidate) => candidate.id === commentId);
    if (!comment) throw new HTTPException(404, { message: "That review comment no longer exists." });

    if (action === "reply") {
      if (!text?.trim()) throw new HTTPException(400, { message: "A reply needs a body." });
      await replyToReviewComment(slug, task.prNumber, commentId, text.trim());
      return c.json({ ok: true });
    }

    if (isRunning(task.id)) throw new HTTPException(409, { message: "Task is still running." });
    const location = comment.line ? `${comment.path}:${comment.line}` : comment.path;
    const instruction =
      action === "fix"
        ? "Address this review comment. Make the change, and if you disagree, say so instead of guessing."
        : "Answer this review comment. Do not change any code — explain only.";
    const prompt = [
      `Review comment from @${comment.author} on ${location} (pull request #${task.prNumber}):`,
      "",
      comment.body.trim(),
      comment.diffHunk ? `\nThe code it is attached to:\n\`\`\`diff\n${comment.diffHunk}\n\`\`\`` : "",
      "",
      instruction,
    ]
      .filter(Boolean)
      .join("\n");

    const runId = await startRun(task.id, { prompt });
    return c.json({ runId });
  });

  /**
   * Hand the task to the cloud. Opens or updates the PR, applies the
   * `autofactory` label so repos using the optional label gate actually run,
   * then follows the workflow run in the background.
   */
  app.post("/tasks/:id/cloud", async (c) => {
    const task = requireTask(c.req.param("id"));
    if (isRunning(task.id)) throw new HTTPException(409, { message: "Stop the local run before handing off to the cloud." });

    const { pr, slug } = await shipTask(task, { draft: false });
    try {
      if (!pr.labels?.includes(AUTOFACTORY_LABEL)) {
        await addLabels(slug, pr.number, [AUTOFACTORY_LABEL]);
      }
    } catch (error) {
      // A missing label is only fatal for repos that opted into the label gate,
      // and we cannot tell from here, so surface it without failing the handoff.
      bus.emit(task.id, undefined, {
        type: "log",
        level: "warn",
        message: `Could not add the '${AUTOFACTORY_LABEL}' label: ${
          error instanceof GitHubError ? error.message : String(error)
        }. If this repo sets AUTOFACTORY_REQUIRE_LABEL, add it by hand.`,
      });
    }

    const sha = pr.headSha ?? (await headSha(workspaceOf(task)));
    updateTask(task.id, { mode: "cloud", status: "running" });
    bus.emit(task.id, undefined, {
      type: "run.started",
      runId: `cloud-${pr.number}`,
      harness: task.harness,
      mode: "cloud",
      workspacePath: pr.url,
    });
    if (sha) void followCloudRun(task, slug, sha);

    return c.json({ url: pr.url, message: `Pull request #${pr.number} is open; following the workflow run.` });
  });

  /** Point-in-time cloud status, for a page load that arrives mid-run. */
  app.get("/tasks/:id/cloud", async (c) => {
    const task = requireTask(c.req.param("id"));
    const dir = workspaceOf(task);
    const slug = await githubSlug(dir);
    if (!slug || !task.prNumber) return c.json({ status: null });

    const pr = await getPullRequest(slug, task.prNumber);
    const sha = pr.headSha;
    if (!sha) return c.json({ status: null });
    const runs = await listWorkflowRuns(slug, sha);
    const run = runs.find((candidate) => /auto.?factory/i.test(candidate.name)) ?? runs[0];
    if (!run) return c.json({ status: null });

    const status: CloudRunStatus = {
      runId: run.id,
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      url: run.url,
      jobs: await listWorkflowJobs(slug, run.id),
      checks: await listCheckRuns(slug, sha),
    };
    return c.json({ status });
  });
}
