/**
 * Renders the markdown in `docs/` with the app's own tokens.
 *
 * A component map rather than a typography plugin: the docs sit inside the tool,
 * so a table here has to match a table in the diff panel, and a class list is the
 * only way to stay on the same neutrals, radii, and type scale as everything
 * else. This is a server component — react-markdown runs at render time and no
 * parser reaches the browser.
 */

import Link from "next/link";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/** Flattens rendered children back to plain text, for heading ids and code blocks. */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && "props" in node) {
    return textOf((node.props as { children?: ReactNode }).children);
  }
  return "";
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

const headingId = (children: ReactNode): string => slugify(textOf(children));

const components: Components = {
  h1: ({ children }) => (
    <h1 className="font-display text-[26px] font-semibold">{children}</h1>
  ),
  // `scroll-mt` keeps a deep link from landing with the heading jammed against
  // the top of the scroll container.
  h2: ({ children }) => (
    <h2
      id={headingId(children)}
      className="mt-11 mb-3 scroll-mt-6 border-t border-line-subtle pt-6 font-display text-[19px] font-semibold"
    >
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 id={headingId(children)} className="mt-7 mb-2 scroll-mt-6 font-display text-[15px] font-semibold">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-6 mb-2 font-display text-[13px] font-semibold text-fg-muted">{children}</h4>
  ),

  p: ({ children }) => <p className="my-4 text-[14px] leading-[1.7] text-fg-muted">{children}</p>,

  a: ({ href, children }) => {
    const target = href ?? "";
    // Internal links get client-side navigation; anything else opens away.
    if (target.startsWith("/")) {
      return (
        <Link href={target} className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
          {children}
        </Link>
      );
    }
    return (
      <a
        href={target}
        target={target.startsWith("#") ? undefined : "_blank"}
        rel="noreferrer"
        className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg"
      >
        {children}
      </a>
    );
  },

  ul: ({ children }) => (
    <ul className="my-4 list-disc space-y-2 pl-5 text-[14px] leading-[1.7] text-fg-muted marker:text-fg-subtle">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-4 list-decimal space-y-2 pl-5 text-[14px] leading-[1.7] text-fg-muted marker:text-fg-subtle">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,

  strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,

  code: ({ children }) => (
    <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[12.5px] text-fg">{children}</code>
  ),
  // Fenced blocks render their own `code` from the flattened text, which keeps
  // the inline `code` style above from also applying inside a block. Reading the
  // text back out is what makes that work without a language tag on every fence.
  pre: ({ children }) => (
    <pre className="my-5 overflow-x-auto rounded-lg border border-line bg-surface p-4">
      <code className="font-mono text-[12.5px] leading-relaxed text-fg-muted">{textOf(children)}</code>
    </pre>
  ),

  table: ({ children }) => (
    <div className="my-5 overflow-x-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-[13px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-surface">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-line px-3 py-2 text-left align-bottom font-medium text-fg">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-b border-line-subtle px-3 py-2 align-top text-fg-muted last:border-b-0">{children}</td>
  ),

  blockquote: ({ children }) => (
    <blockquote className="my-5 border-l-2 border-line-strong pl-4 text-fg-subtle">{children}</blockquote>
  ),
  hr: () => <hr className="my-8 border-line-subtle" />,
};

export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children}
    </ReactMarkdown>
  );
}
