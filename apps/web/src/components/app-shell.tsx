"use client";

import clsx from "clsx";
import {
  AlertTriangle,
  BookOpen,
  FolderGit2,
  LayoutGrid,
  ListTodo,
  Settings,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useStore } from "@/lib/store";
import { ThemeToggle } from "./theme-toggle";
import { StatusDot } from "./ui";

const NAV = [
  { href: "/", label: "Tasks", icon: ListTodo },
  { href: "/command-center", label: "Command Center", icon: LayoutGrid },
  { href: "/repos", label: "Repos", icon: FolderGit2 },
  { href: "/setup", label: "Setup", icon: Settings },
  { href: "/docs", label: "Docs", icon: BookOpen },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { tasks, daemonError, setup } = useStore();
  const pathname = usePathname();
  const running = tasks.filter((task) => task.running).length;
  const awaiting = tasks.filter((task) => task.status === "awaiting_approval").length;

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-surface">
        <div className="flex items-center gap-2.5 px-3 py-3.5">
          <span className="flex size-7 items-center justify-center rounded-md bg-accent">
            <Zap className="size-4 text-accent-fg" strokeWidth={2} fill="currentColor" />
          </span>
          <div className="leading-tight">
            <div className="font-display text-[13px] font-semibold">Software Factory</div>
            <div className="text-[11px] text-fg-subtle">LaunchDarkly</div>
          </div>
        </div>

        <nav className="flex flex-col gap-px px-2">
          {NAV.map((item) => {
            const active = item.href === "/" ? pathname === "/" || pathname.startsWith("/tasks") : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px]",
                  active
                    ? "bg-raised font-medium text-fg"
                    : "text-fg-muted hover:bg-raised/60 hover:text-fg",
                )}
              >
                <item.icon
                  className={clsx("size-4", active ? "text-accent-text" : "text-fg-subtle")}
                  strokeWidth={1.75}
                />
                {item.label}
                {item.href === "/" && awaiting > 0 ? <Count tone="warning">{awaiting}</Count> : null}
                {item.href === "/command-center" && running > 0 ? <Count>{running}</Count> : null}
              </Link>
            );
          })}
        </nav>

        <TaskRail />

        <div className="mt-auto flex items-center gap-2 border-t border-line-subtle px-3 py-2 text-[11px]">
          <div className="min-w-0 flex-1">
            {daemonError ? (
              <div className="flex items-start gap-1.5 text-danger-text">
                <AlertTriangle className="mt-px size-3 shrink-0" strokeWidth={1.75} />
                <span>Daemon unreachable</span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-fg-subtle">
                <span className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-success" />
                  Daemon connected
                </span>
                {setup ? (
                  <span className={setup.ready ? "text-fg-subtle" : "text-warning-text"}>
                    {setup.ready ? "LD ready" : "LD setup"}
                  </span>
                ) : null}
              </div>
            )}
          </div>
          <ThemeToggle />
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}

/** A nav counter. Quiet by default — a number only turns amber if it's blocking. */
function Count({ children, tone }: { children: ReactNode; tone?: "warning" }) {
  return (
    <span
      className={clsx(
        "tabular ml-auto rounded px-1 text-[11px] font-medium",
        tone === "warning" ? "bg-warning-bg text-warning-text" : "bg-active text-fg-muted",
      )}
    >
      {children}
    </span>
  );
}

/** The recent-task rail. Clicking a task opens it; status is live from the firehose. */
function TaskRail() {
  const { tasks } = useStore();
  const pathname = usePathname();
  if (tasks.length === 0) return null;

  return (
    <div className="mt-6 flex min-h-0 flex-1 flex-col">
      <div className="eyebrow px-3 pb-1">Recent</div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {tasks.slice(0, 24).map((task) => (
          <Link
            key={task.id}
            href={`/tasks/${task.id}`}
            className={clsx(
              "flex h-7 items-center gap-2 rounded-md px-2.5 text-[13px]",
              pathname === `/tasks/${task.id}`
                ? "bg-raised text-fg"
                : "text-fg-muted hover:bg-raised/60 hover:text-fg",
            )}
          >
            <StatusDot status={task.status} />
            <span className="truncate">{task.title}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
