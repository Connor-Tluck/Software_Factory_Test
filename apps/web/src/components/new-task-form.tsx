"use client";

import type { HarnessKind, RunMode } from "@swf/contracts";
import { CornerDownLeft, GitBranch, Cloud, HardDrive } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { HARNESS_HINTS, HARNESS_LABELS, MODE_HINTS, MODE_LABELS, REPO_HINT } from "@/lib/copy";
import { useFlags } from "@/lib/flags";
import { useStore } from "@/lib/store";
import { Button, Segmented, Select, Tooltip } from "./ui";

const MODES: { id: RunMode; icon: typeof HardDrive }[] = [
  { id: "local", icon: HardDrive },
  { id: "worktree", icon: GitBranch },
  { id: "cloud", icon: Cloud },
];

const HARNESSES: { id: HarnessKind; label: string; hint: string }[] = (
  ["claude", "autofactory"] as const
).map((id) => ({ id, label: HARNESS_LABELS[id], hint: HARNESS_HINTS[id] }));

export function NewTaskForm() {
  const { repos, refresh, setup } = useStore();
  const { flags } = useFlags();
  const router = useRouter();
  const [repoId, setRepoId] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [modeOverride, setModeOverride] = useState<RunMode>();
  const [harnessOverride, setHarnessOverride] = useState<HarnessKind>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // The control plane picks the defaults and which modes exist at all; an
  // explicit click still wins, as long as that mode is still enabled.
  const availableModes = MODES.filter((option) => flags.runModesEnabled[option.id]);
  const mode =
    modeOverride && flags.runModesEnabled[modeOverride]
      ? modeOverride
      : (availableModes[0]?.id ?? "local");
  const harness = harnessOverride ?? flags.harnessDefault;

  const selectedRepo = repoId || repos[0]?.id || "";
  const chainNotReady = harness === "autofactory" && setup && !setup.ready;

  async function submit(): Promise<void> {
    if (!selectedRepo || !prompt.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const { task } = await api.createTask({
        repoId: selectedRepo,
        prompt: prompt.trim(),
        mode,
        harness,
      });
      setPrompt("");
      await refresh();
      router.push(`/tasks/${task.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  if (repos.length === 0) return null;

  return (
    <div className="rounded-lg border border-line bg-surface">
      <textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
        }}
        rows={3}
        placeholder={
          harness === "autofactory"
            ? "Describe the change you already made, or leave a note for the reviewer…"
            : "What do you want to ship?"
        }
        className="w-full resize-none bg-transparent px-4 py-3.5 text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
      />

      <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle px-2.5 py-2.5">
        <Tooltip content={REPO_HINT}>
          <Select
            value={selectedRepo}
            onChange={(event) => setRepoId(event.target.value)}
            className="max-w-44"
            aria-label="Repository"
          >
            {repos.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.name}
              </option>
            ))}
          </Select>
        </Tooltip>

        <Segmented value={harness} onChange={setHarnessOverride} options={HARNESSES} />

        <Segmented
          value={mode}
          onChange={setModeOverride}
          options={availableModes.map((option) => ({
            id: option.id,
            hint: MODE_HINTS[option.id],
            label: (
              <>
                <option.icon className="size-3.5" strokeWidth={1.75} />
                {MODE_LABELS[option.id]}
              </>
            ),
          }))}
        />

        {/* The wrapper is the flex item once a tooltip is in play, so the
            push-right has to live on it rather than on the button. */}
        <Tooltip
          className="ml-auto"
          content={
            prompt.trim()
              ? "Create the task and start the run. ⌘↵ in the prompt does the same."
              : "Describe what you want changed above first."
          }
        >
          <Button variant="primary" disabled={!prompt.trim() || busy} onClick={() => void submit()}>
            Start task
            <CornerDownLeft className="size-3.5" strokeWidth={1.75} />
          </Button>
        </Tooltip>
      </div>

      {chainNotReady ? (
        <p className="border-t border-line-subtle px-4 py-2 text-xs text-warning-text">
          The AutoFactory chain needs LaunchDarkly configured before it can run. See Setup.
        </p>
      ) : null}
      {error ? <p className="border-t border-line-subtle px-4 py-2 text-xs text-danger-text">{error}</p> : null}
    </div>
  );
}
