/**
 * Reads the markdown in `docs/` off disk, at build time.
 *
 * The files live at the repository root rather than inside this app so they stay
 * readable in the repo and on GitHub, which means the app has to find them: npm
 * runs the web workspace with `apps/web` as the cwd, but a build driven from the
 * root does not. Two fixed candidates cover both. Searching upwards would also
 * work and is what this used to do, but an unbounded walk makes Turbopack trace
 * the entire project into the build output.
 */

import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DOC_PAGES } from "./docs";

const PROBE = `${DOC_PAGES[0].slug}.md`;

let cachedRoot: string | undefined;

function docsRoot(): string {
  if (cachedRoot) return cachedRoot;
  const candidates = [
    join(process.cwd(), "docs"),
    join(process.cwd(), "..", "..", "docs"),
  ];
  const found = candidates.find((candidate) => existsSync(join(candidate, PROBE)));
  if (!found) {
    throw new Error(
      `Could not find docs/${PROBE}. Looked in: ${candidates.join(", ")} (cwd ${process.cwd()}).`,
    );
  }
  cachedRoot = found;
  return found;
}

export function readDoc(slug: string): string | undefined {
  // The slug always comes from the manifest rather than straight off the URL, so
  // an unknown one is a missing page rather than something to sanitize.
  if (!DOC_PAGES.some((page) => page.slug === slug)) return undefined;
  const path = join(docsRoot(), `${slug}.md`);
  if (!existsSync(path)) return undefined;
  return readFileSync(path, "utf8");
}
