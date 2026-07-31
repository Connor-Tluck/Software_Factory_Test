/**
 * The documentation table of contents.
 *
 * Order here is the order in the sidebar, and a page that is not listed does not
 * exist as far as the app is concerned — the markdown in `docs/` is the content,
 * but this is the manifest. Kept free of `node:fs` so the nav, which is a client
 * component, can import it; reading the files themselves lives in
 * `docs-content.ts`, which is server-only.
 */

export interface DocPage {
  /** URL segment and markdown filename, without the extension. */
  slug: string;
  title: string;
  /** One line, shown on the docs index. */
  summary: string;
}

export interface DocSection {
  label: string;
  pages: DocPage[];
}

export const DOC_SECTIONS: DocSection[] = [
  {
    label: "Start here",
    pages: [
      {
        slug: "overview",
        title: "Overview",
        summary:
          "What Software Factory is, the problem it was built for, and why it matters to LaunchDarkly and to developers.",
      },
      {
        slug: "getting-started",
        title: "Getting started",
        summary: "Requirements, install, credentials, and your first run.",
      },
      {
        slug: "using-the-factory",
        title: "Using the factory",
        summary:
          "The day-to-day walkthrough: harnesses, run modes, review, approval gates, shipping, and Command Center.",
      },
    ],
  },
  {
    label: "Reference",
    pages: [
      {
        slug: "architecture",
        title: "Architecture",
        summary: "The three processes, the pairing token, the harnesses, and the two LaunchDarkly projects.",
      },
      {
        slug: "events-and-state",
        title: "Events and state",
        summary: "The normalized event union, the SSE streams, and the SQLite schema behind them.",
      },
      {
        slug: "configuration",
        title: "Configuration",
        summary: "Credentials, environment variables, and every flag that governs the app.",
      },
      {
        slug: "daemon-api",
        title: "Daemon API",
        summary: "Every endpoint the daemon exposes, and what each one expects.",
      },
    ],
  },
  {
    label: "Contributing",
    pages: [
      {
        slug: "development",
        title: "Development",
        summary: "Repository layout, scripts, conventions, and the contract for keeping these docs true.",
      },
    ],
  },
];

export const DOC_PAGES: DocPage[] = DOC_SECTIONS.flatMap((section) => section.pages);

export function findDocPage(slug: string): DocPage | undefined {
  return DOC_PAGES.find((page) => page.slug === slug);
}

/** Previous and next page in reading order, for the footer pager. */
export function docNeighbors(slug: string): { previous?: DocPage; next?: DocPage } {
  const index = DOC_PAGES.findIndex((page) => page.slug === slug);
  if (index === -1) return {};
  return { previous: DOC_PAGES[index - 1], next: DOC_PAGES[index + 1] };
}
