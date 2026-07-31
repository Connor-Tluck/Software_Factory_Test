import type { ReactNode } from "react";
import { DocsNav } from "@/components/docs-nav";

/**
 * Docs get their own rail inside the app shell. It is the one place in the app
 * with enough pages to need a table of contents, and hanging them off the main
 * nav would bury four screens of product under nine screens of prose.
 */
export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 overflow-y-auto border-r border-line-subtle px-3 py-6 lg:block">
        <DocsNav />
      </aside>
      <div className="min-w-0 flex-1 px-8 py-8">
        <div className="mx-auto max-w-3xl">{children}</div>
      </div>
    </div>
  );
}
