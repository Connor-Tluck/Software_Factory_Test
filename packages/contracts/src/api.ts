/**
 * The daemon's HTTP contract. The daemon validates every request body against
 * these schemas; the web client infers its argument types from the same source,
 * so a drift between the two is a compile error rather than a runtime 400.
 */

import { z } from "zod";

export const runModeSchema = z.enum(["local", "worktree", "cloud"]);
export const harnessSchema = z.enum(["claude", "autofactory"]);
export const diffSourceSchema = z.enum(["local", "branch", "pr"]);

export const addRepoSchema = z.object({
  path: z.string().min(1),
  name: z.string().min(1).optional(),
});

export const createTaskSchema = z.object({
  repoId: z.string().min(1),
  prompt: z.string().min(1),
  title: z.string().min(1).optional(),
  mode: runModeSchema.default("local"),
  harness: harnessSchema.default("claude"),
  /** Base branch for worktree mode. Defaults to the repo's default branch. */
  base: z.string().optional(),
  /** Start the run immediately. False creates the task without executing. */
  start: z.boolean().default(true),
});

export const followUpSchema = z.object({
  text: z.string().min(1),
  /**
   * Set when the message came from the diff panel's inline comment box. The
   * daemon prefixes the prompt with the file and line range so the agent knows
   * exactly what the feedback refers to.
   */
  anchor: z
    .object({
      path: z.string().min(1),
      startLine: z.number().int().positive(),
      endLine: z.number().int().positive(),
    })
    .optional(),
});

/**
 * A batch of inline comments submitted together, which behaves like submitting
 * a GitHub review: the agent picks all of them up in one follow-up rather than
 * reacting to each as it is written.
 */
export const reviewBatchSchema = z.object({
  comments: z
    .array(
      z.object({
        path: z.string().min(1),
        startLine: z.number().int().positive(),
        endLine: z.number().int().positive(),
        text: z.string().min(1),
      }),
    )
    .min(1),
});

export const handoffSchema = z.object({
  mode: runModeSchema,
});

export const resolveGateSchema = z.object({
  approved: z.boolean(),
});

export const stagePathsSchema = z.object({
  paths: z.array(z.string().min(1)).min(1),
});

export const revertHunkSchema = z.object({
  path: z.string().min(1),
  hunkIndex: z.number().int().nonnegative(),
});

export const createPrSchema = z.object({
  title: z.string().min(1).optional(),
  body: z.string().optional(),
  draft: z.boolean().default(false),
});

export const prCommentActionSchema = z.object({
  commentId: z.number().int().positive(),
  action: z.enum(["reply", "fix", "ask"]),
  text: z.string().optional(),
});

export const saveCredentialsSchema = z.object({
  values: z.record(z.string(), z.string()),
});

export type SaveCredentialsInput = z.infer<typeof saveCredentialsSchema>;
export type AddRepoInput = z.infer<typeof addRepoSchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type FollowUpInput = z.infer<typeof followUpSchema>;
export type ReviewBatchInput = z.infer<typeof reviewBatchSchema>;
export type HandoffInput = z.infer<typeof handoffSchema>;
export type ResolveGateInput = z.infer<typeof resolveGateSchema>;
export type StagePathsInput = z.infer<typeof stagePathsSchema>;
export type RevertHunkInput = z.infer<typeof revertHunkSchema>;
export type CreatePrInput = z.infer<typeof createPrSchema>;
export type PrCommentActionInput = z.infer<typeof prCommentActionSchema>;

/** Default port the daemon binds on loopback. */
export const DEFAULT_DAEMON_PORT = 4319;
