"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DOC_SECTIONS } from "@/lib/docs";

export function DocsNav() {
  const pathname = usePathname();

  return (
    <nav className="flex flex-col gap-6">
      <Link
        href="/docs"
        className={clsx(
          "flex h-7 items-center rounded-md px-2.5 text-[13px]",
          pathname === "/docs" ? "bg-raised font-medium text-fg" : "text-fg-muted hover:bg-raised/60 hover:text-fg",
        )}
      >
        All docs
      </Link>

      {DOC_SECTIONS.map((section) => (
        <div key={section.label}>
          <div className="eyebrow px-2.5 pb-1.5">{section.label}</div>
          <div className="flex flex-col gap-px">
            {section.pages.map((page) => {
              const href = `/docs/${page.slug}`;
              const active = pathname === href;
              return (
                <Link
                  key={page.slug}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={clsx(
                    "flex min-h-7 items-center rounded-md px-2.5 py-1 text-[13px]",
                    active
                      ? "bg-raised font-medium text-fg"
                      : "text-fg-muted hover:bg-raised/60 hover:text-fg",
                  )}
                >
                  {page.title}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
