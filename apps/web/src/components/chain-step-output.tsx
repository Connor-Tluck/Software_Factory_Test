"use client";

/**
 * Renders an AutoFactory agent's handoff output in the Chain tab.
 *
 * Outputs arrive as markdown briefs (headings, tables, lists). A plain `<pre>`
 * makes them hard to scan; this uses the same parser as the docs with tighter
 * spacing for a side panel.
 */

import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AlertTriangle } from "lucide-react";

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && "props" in node) {
    return textOf((node.props as { children?: ReactNode }).children);
  }
  return "";
}

/** Trim leading horizontal rules agents often emit before a brief. */
export function cleanStepOutput(text: string): string {
  return text.replace(/^(?:\s*---\s*\n+)+/, "").trim();
}

/** Anthropic credit / API failures sometimes land in `output` as raw JSON. */
function parseApiError(text: string): string | undefined {
  const match = text.match(/^\d{3}\s*(\{[\s\S]+\})$/);
  if (!match) return undefined;
  try {
    const body = JSON.parse(match[1]) as { error?: { message?: string } };
    return body.error?.message;
  } catch {
    return undefined;
  }
}

const components: Components = {
  h1: ({ children }) => (
    <h4 className="mt-3 mb-1.5 font-display text-[13px] font-semibold text-fg first:mt-0">{children}</h4>
  ),
  h2: ({ children }) => (
    <h4 className="mt-3 mb-1.5 font-display text-[13px] font-semibold text-fg first:mt-0">{children}</h4>
  ),
  h3: ({ children }) => (
    <h5 className="mt-2.5 mb-1 text-[12px] font-semibold text-fg first:mt-0">{children}</h5>
  ),
  h4: ({ children }) => (
    <h5 className="mt-2 mb-1 text-[12px] font-medium text-fg-muted first:mt-0">{children}</h5>
  ),
  p: ({ children }) => <p className="my-2 text-[12px] leading-relaxed text-fg-muted">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-fg-muted marker:text-fg-subtle">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-4 text-[12px] leading-relaxed text-fg-muted marker:text-fg-subtle">
      {children}
    </ol>
  ),
  li: ({ children }) => <li>{children}</li>,
  strong: ({ children }) => <strong className="font-medium text-fg">{children}</strong>,
  em: ({ children }) => <em className="text-fg-muted">{children}</em>,
  code: ({ children }) => (
    <code className="rounded bg-raised px-1 py-0.5 font-mono text-[11px] text-fg">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md border border-line bg-canvas px-2.5 py-2">
      <code className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-muted">{textOf(children)}</code>
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-md border border-line">
      <table className="w-full border-collapse text-[11px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-surface">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-line px-2 py-1.5 text-left font-medium text-fg">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-b border-line-subtle px-2 py-1.5 align-top text-fg-muted last:border-b-0">{children}</td>
  ),
  hr: () => <hr className="my-3 border-line-subtle" />,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-line-strong pl-3 text-[12px] text-fg-subtle">{children}</blockquote>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-accent-text underline underline-offset-2 hover:text-fg"
    >
      {children}
    </a>
  ),
};

export function ChainStepOutput({ text }: { text: string }) {
  const cleaned = cleanStepOutput(text);
  if (!cleaned) return null;

  const apiError = parseApiError(cleaned);
  if (apiError) {
    return (
      <div className="mt-2 flex gap-2 rounded-md border border-danger-border bg-danger-bg px-2.5 py-2 text-[12px] text-danger-text">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
        <span>{apiError}</span>
      </div>
    );
  }

  return (
    <div className="mt-2 max-h-80 overflow-y-auto rounded-md border border-line bg-canvas px-3 py-2.5">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {cleaned}
      </ReactMarkdown>
    </div>
  );
}
