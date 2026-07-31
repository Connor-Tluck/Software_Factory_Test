/**
 * The words used to explain a run mode and a harness to whoever is looking at
 * them.
 *
 * These show up in three places — the new-task controls, the metadata on a task
 * row, and a Command Center cell — so they live here instead of next to any one
 * of them. The hints are written as consequences rather than definitions
 * ("your checkout is untouched", not "creates a git worktree"), because the
 * question someone hovering actually has is what this does to their machine.
 */

import type { HarnessKind, RunMode } from "@swf/contracts";

export const MODE_LABELS: Record<RunMode, string> = {
  local: "Local",
  worktree: "Worktree",
  cloud: "Cloud",
};

export const MODE_HINTS: Record<RunMode, string> = {
  local:
    "Runs in your checkout, on the branch you are already on. Edits land uncommitted for you to review. Fastest, but only safe one task at a time.",
  worktree:
    "Gets its own branch and its own folder, cut from the repo's base branch. Your checkout is untouched, so several tasks can run side by side.",
  cloud:
    "Commits, pushes a branch, opens a pull request, and runs in GitHub Actions. Close the app and walk away — progress still streams back here.",
};

export const HARNESS_LABELS: Record<HarnessKind, string> = {
  claude: "Agent",
  autofactory: "AutoFactory chain",
};

export const HARNESS_HINTS: Record<HarnessKind, string> = {
  claude:
    "Open-ended work. Describe what you want built and the agent writes it, with LaunchDarkly tools and skills available.",
  autofactory:
    "Six governed agents — flag, metrics, tests, review — with approval gates between them. Runs on a change you already wrote rather than writing one.",
};

export const REPO_HINT =
  "The git checkout this task runs against. Worktrees, diffs, and pull requests all hang off the repo you pick here.";

/** The `agent · worktree` metadata label, spelled out for a tooltip. */
export function describeTask(harness: HarnessKind, mode: RunMode): string {
  return `${HARNESS_LABELS[harness]} in ${MODE_LABELS[mode]} mode. ${MODE_HINTS[mode]}`;
}
