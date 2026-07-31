"use client";

import { FolderPlus, ListTodo } from "lucide-react";
import Link from "next/link";
import { NewTaskForm } from "@/components/new-task-form";
import { Card, EmptyState, Eyebrow, StatusBadge, StatusDot, Tooltip } from "@/components/ui";
import { describeTask } from "@/lib/copy";
import { useStore } from "@/lib/store";

export default function TasksPage() {
  const { tasks, repos, loading, daemonError } = useStore();

  return (
    <div className="mx-auto max-w-5xl px-8 py-8">
      <header className="mb-6">
        <h1 className="font-display text-[22px] font-semibold">Tasks</h1>
        <p className="mt-1 text-[13px] text-fg-muted">
          A task is one unit of work: a prompt, a workspace, and a diff you review before it ships.
        </p>
      </header>

      {daemonError ? (
        <Card className="mb-6 border-danger-border p-4">
          <h2 className="text-sm font-medium text-danger-text">The local agent daemon is not reachable</h2>
          <p className="mt-1 text-sm text-fg-muted">{daemonError}</p>
          <p className="mt-2 font-mono text-xs text-fg-subtle">npm run dev:daemon</p>
        </Card>
      ) : null}

      {repos.length === 0 && !loading ? (
        <EmptyState title="Connect a repository to get started" icon={<FolderPlus className="size-6" strokeWidth={1.5} />}>
          Agents work against a local git checkout. Add one and every task, worktree, and diff hangs off it.{" "}
          <Link href="/repos" className="text-accent-text underline underline-offset-2">
            Add a repo
          </Link>
        </EmptyState>
      ) : (
        <NewTaskForm />
      )}

      <div className="mt-8">
        {tasks.length === 0 && repos.length > 0 && !loading ? (
          <EmptyState title="No tasks yet" icon={<ListTodo className="size-5" strokeWidth={1.5} />}>
            Describe something you want changed above. Use the AutoFactory chain when you have already written a
            change and want it flagged, instrumented, tested, and reviewed.
          </EmptyState>
        ) : null}

        {tasks.length > 0 ? (
          <>
            <Eyebrow className="mb-2 px-1">All tasks</Eyebrow>
            {/*
              One list with hairline dividers rather than a card per row. At ten
              tasks the stack of separate boxes turns into visual gravel, and
              rows are what you actually scan down.
            */}
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              {tasks.map((task) => {
                const repo = repos.find((candidate) => candidate.id === task.repoId);
                return (
                  <Link
                    key={task.id}
                    href={`/tasks/${task.id}`}
                    className="flex items-center gap-3 border-b border-line-subtle px-4 py-3 last:border-b-0 hover:bg-raised"
                  >
                    <StatusDot status={task.status} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{task.title}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] text-fg-subtle">
                        <span>{repo?.name ?? "unknown repo"}</span>
                        {task.branch ? (
                          <>
                            <span aria-hidden>·</span>
                            <span className="truncate font-mono">{task.branch}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    {/*
                      Harness and mode are metadata, not state, so they get the
                      uppercase mono treatment and no color. The dot is the only
                      thing on the row competing for attention. Abbreviated to
                      two words to stay out of the way, which is exactly why it
                      needs the hover to spell itself out.
                    */}
                    {/* The breakpoint lives on its own wrapper: `hidden` and the
                        tooltip's own `inline-flex` are the same CSS property, so
                        putting both on one element is a coin flip. */}
                    <span className="hidden sm:inline-flex">
                      <Tooltip content={describeTask(task.harness, task.mode)}>
                        <span className="meta-label">
                          {task.harness === "autofactory" ? "chain" : "agent"} · {task.mode}
                        </span>
                      </Tooltip>
                    </span>
                    <StatusBadge status={task.status} />
                  </Link>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
