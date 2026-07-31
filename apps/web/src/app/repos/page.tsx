"use client";

import { ExternalLink, FolderGit2, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Repo } from "@swf/contracts";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, inputClass } from "@/components/ui";

export default function ReposPage() {
  const { repos, refresh } = useStore();
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [pendingRemoval, setPendingRemoval] = useState<Repo>();
  const [removing, setRemoving] = useState(false);

  async function add(): Promise<void> {
    if (!path.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.addRepo(path.trim());
      setPath("");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    if (!pendingRemoval || removing) return;
    setRemoving(true);
    setError(undefined);
    try {
      await api.removeRepo(pendingRemoval.id);
      setPendingRemoval(undefined);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-8 py-8">
      <header className="mb-5">
        <h1 className="font-display text-[22px] font-semibold">Repositories</h1>
        <p className="mt-1 text-[13px] text-fg-muted">
          Local checkouts the agents work in. Worktree tasks branch from each repo&apos;s default branch.
        </p>
      </header>

      <Card className="mb-6 p-4">
        <Field label="Repository path" hint="An absolute path to a git working tree. ~ is expanded.">
          <div className="flex gap-2">
            <input
              value={path}
              onChange={(event) => setPath(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void add();
              }}
              placeholder="/Users/you/code/your-app"
              className={inputClass}
            />
            <Button variant="primary" disabled={!path.trim() || busy} onClick={() => void add()}>
              Add
            </Button>
          </div>
        </Field>
        {error ? <p className="mt-2 text-xs text-danger-text">{error}</p> : null}
      </Card>

      {repos.length === 0 ? (
        <EmptyState title="No repositories connected" icon={<FolderGit2 className="size-5" strokeWidth={1.5} />}>
          Add the checkout you want agents to work in.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-lg border border-line bg-surface">
          {repos.map((repo) => (
            <div
              key={repo.id}
              className="flex items-center gap-3 border-b border-line-subtle px-4 py-2.5 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{repo.name}</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-fg-subtle">{repo.path}</div>
              </div>
              {repo.slug && repo.webUrl ? (
                <a
                  href={repo.webUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open ${repo.slug}`}
                  className="shrink-0 rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                >
                  <Badge mono className="hover:bg-active hover:text-fg">
                    {repo.slug}
                    <ExternalLink className="size-2.5" strokeWidth={2} />
                  </Badge>
                </a>
              ) : repo.slug ? (
                <Badge mono>{repo.slug}</Badge>
              ) : null}
              <Badge mono>{repo.defaultBranch}</Badge>
              <Button
                variant="ghost"
                size="sm"
                title="Remove repository"
                onClick={() => setPendingRemoval(repo)}
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
              </Button>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingRemoval)}
        title="Remove this repository?"
        confirmLabel="Remove"
        busy={removing}
        onConfirm={() => void remove()}
        onCancel={() => setPendingRemoval(undefined)}
      >
        <p>
          <span className="font-medium text-fg">{pendingRemoval?.name}</span> will be removed from the
          factory, along with its tasks and their history.
        </p>
        <p className="mt-2">
          The checkout at <span className="font-mono text-[12px]">{pendingRemoval?.path}</span> is left
          alone — nothing on disk is deleted.
        </p>
      </ConfirmDialog>
    </div>
  );
}
