"use client";

/**
 * Stop a run and say what happened.
 *
 * Aborting is not instant — the harness has to unwind a subprocess before the
 * `run.finished` event that clears the running state arrives — so without a
 * pending label the button looks broken for the second or two in between. The
 * cases where the daemon has nothing to abort matter just as much: silence there
 * is exactly how a stale "running" state becomes a button that does nothing.
 */

import clsx from "clsx";
import { Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";

export function StopRunButton({
  taskId,
  size = "md",
  variant = "danger",
  className,
  onResolved,
}: {
  taskId: string;
  size?: "sm" | "md";
  variant?: "danger" | "secondary";
  /** Applied to the wrapper, so callers can position it inside their own layout. */
  className?: string;
  /** Called once the daemon has confirmed the run is no longer live. */
  onResolved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const stop = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.stopTask(taskId);
      if (!result.stopped && !result.reconciled) {
        setError("The daemon has no run in progress for this task.");
      }
      onResolved?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={clsx("relative", className)}>
      <Button variant={variant} size={size} disabled={busy} onClick={() => void stop()}>
        <Square className="size-3.5" strokeWidth={1.5} />
        {busy ? "Stopping…" : "Stop"}
      </Button>
      {error ? (
        <p className="absolute top-full right-0 z-10 mt-1 w-64 rounded-md border border-danger-border bg-raised px-2 py-1.5 text-xs text-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
