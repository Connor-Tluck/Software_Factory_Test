/**
 * Locations inside this monorepo that the daemon needs at run time.
 *
 * Resolved relative to the compiled file rather than `process.cwd()`, so the
 * daemon works the same whether it is started from the repo root, from
 * `apps/daemon`, or through `npm run dev`.
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function findRepoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, "vendor", "autofactory", "package.json"))) return dir;
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export const REPO_ROOT = findRepoRoot();

/** The vendored AutoFactory checkout — source of the committed agent configs. */
export const VENDOR_ROOT = join(REPO_ROOT, "vendor", "autofactory");
