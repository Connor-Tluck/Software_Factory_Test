import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { DOC_PAGES, docNeighbors, findDocPage } from "@/lib/docs";
import { readDoc } from "@/lib/docs-content";

/**
 * Prerendered at build time, which is also what keeps the markdown out of the
 * deployed runtime: the pages are static HTML, so nothing has to read `docs/`
 * off disk once the app is built.
 */
export function generateStaticParams(): { slug: string }[] {
  return DOC_PAGES.map((page) => ({ slug: page.slug }));
}

/** Anything not in the manifest is a 404, so no request ever reaches the filesystem. */
export const dynamicParams = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const page = findDocPage((await params).slug);
  if (!page) return {};
  return {
    title: `${page.title} — Software Factory docs`,
    description: page.summary,
  };
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = findDocPage(slug);
  const markdown = page && readDoc(slug);
  if (!page || !markdown) notFound();

  const { previous, next } = docNeighbors(slug);

  return (
    <article>
      <Markdown>{markdown}</Markdown>

      {previous || next ? (
        <nav className="mt-12 flex gap-3 border-t border-line-subtle pt-5">
          {previous ? <Pager page={previous} direction="previous" /> : null}
          {next ? <Pager page={next} direction="next" /> : null}
        </nav>
      ) : null}
    </article>
  );
}

function Pager({
  page,
  direction,
}: {
  page: { slug: string; title: string };
  direction: "previous" | "next";
}) {
  const next = direction === "next";
  return (
    <Link
      href={`/docs/${page.slug}`}
      className={`group flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-line bg-surface px-4 py-3 hover:border-line-strong ${
        next ? "flex-row-reverse text-right" : ""
      }`}
    >
      {next ? (
        <ArrowRight className="size-4 shrink-0 text-fg-subtle group-hover:text-fg" strokeWidth={1.5} />
      ) : (
        <ArrowLeft className="size-4 shrink-0 text-fg-subtle group-hover:text-fg" strokeWidth={1.5} />
      )}
      <span className="min-w-0">
        <span className="eyebrow block">{next ? "Next" : "Previous"}</span>
        <span className="block truncate text-[13px] font-medium">{page.title}</span>
      </span>
    </Link>
  );
}
