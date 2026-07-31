import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { DOC_SECTIONS } from "@/lib/docs";

export const metadata: Metadata = {
  title: "Docs — LaunchDarkly Software Factory",
  description: "How Software Factory works and how to use it.",
};

export default function DocsIndexPage() {
  return (
    <div>
      <header>
        <div className="eyebrow">Documentation</div>
        <h1 className="mt-1 font-display text-[26px] font-semibold">How Software Factory works</h1>
        <p className="mt-2 text-[14px] leading-[1.7] text-fg-muted">
          Software Factory runs coding agents against your own checkouts and shows you the diff, the
          tool calls, and the approval gates as they happen. Start with the overview for why it exists,
          or jump straight to the walkthrough if you just want to use it.
        </p>
      </header>

      {DOC_SECTIONS.map((section) => (
        <section key={section.label} className="mt-9">
          <div className="eyebrow">{section.label}</div>
          <div className="mt-3 overflow-hidden rounded-lg border border-line bg-surface">
            {section.pages.map((page) => (
              <Link
                key={page.slug}
                href={`/docs/${page.slug}`}
                className="group flex items-center gap-4 border-b border-line-subtle px-4 py-3 last:border-b-0 hover:bg-raised/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">{page.title}</div>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-fg-muted">{page.summary}</p>
                </div>
                <ArrowRight
                  className="size-4 shrink-0 text-fg-subtle group-hover:text-fg"
                  strokeWidth={1.5}
                  aria-hidden
                />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
