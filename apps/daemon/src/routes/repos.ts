import { addRepoSchema, type Repo } from "@swf/contracts";
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { basename, resolve as resolvePath } from "node:path";
import { currentBranch, defaultBranch, isGitRepo, isDirty, remoteWebUrl, repoSlug } from "../git.js";
import { deleteRepo, getRepoByPath, insertRepo, listRepos } from "../store.js";

/**
 * Attach the remote's browsable URL.
 *
 * Read from git on each request instead of being stored: it costs one cheap call
 * per repo on a list that only refreshes on page load and run status changes,
 * and in exchange the link is never stale and needs no backfill for repos that
 * were added before it existed.
 */
async function withWebUrls(repos: Repo[]): Promise<Repo[]> {
  return Promise.all(
    repos.map(async (repo) => {
      const webUrl = await remoteWebUrl(repo.path);
      return webUrl ? { ...repo, webUrl } : repo;
    }),
  );
}

export function registerRepoRoutes(app: Hono): void {
  app.get("/repos", async (c) => c.json({ repos: await withWebUrls(listRepos()) }));

  /**
   * Register a local checkout. Validated eagerly because every later failure
   * mode (no worktrees, no diff, no base ref) traces back to a path that was
   * not actually a git repo.
   */
  app.post("/repos", async (c) => {
    const body = addRepoSchema.parse(await c.req.json());
    const path = resolvePath(body.path.replace(/^~(?=\/|$)/, process.env.HOME ?? "~"));

    if (!(await isGitRepo(path))) {
      throw new HTTPException(400, { message: `${path} is not a git repository.` });
    }
    const existing = getRepoByPath(path);
    if (existing) return c.json({ repo: (await withWebUrls([existing]))[0] });

    const repo = insertRepo({
      name: body.name ?? basename(path),
      path,
      slug: await repoSlug(path),
      defaultBranch: await defaultBranch(path),
    });
    return c.json({ repo: (await withWebUrls([repo]))[0] }, 201);
  });

  /** Live git facts the task form needs, read fresh rather than from the row. */
  app.get("/repos/:id/state", async (c) => {
    const repo = listRepos().find((r) => r.id === c.req.param("id"));
    if (!repo) throw new HTTPException(404, { message: "Unknown repo." });
    return c.json({
      branch: await currentBranch(repo.path),
      defaultBranch: repo.defaultBranch,
      dirty: await isDirty(repo.path),
    });
  });

  app.delete("/repos/:id", (c) => {
    deleteRepo(c.req.param("id"));
    return c.json({ ok: true });
  });
}
