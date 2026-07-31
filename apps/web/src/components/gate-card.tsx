"use client";

import { ShieldAlert } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import type { GateState } from "@/lib/use-task-stream";
import { Button } from "./ui";

/**
 * A blocking human decision.
 *
 * The run is parked on a promise in the daemon while this is on screen, so
 * answering here is what resumes it. Nothing has been created for the gated
 * step yet — that is the whole point of a pre-execution gate, and it is worth
 * saying on the card so approving feels safe.
 */
export function GateCard({ gate }: { gate: GateState }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function resolve(approved: boolean): Promise<void> {
    setBusy(true);
    setError(undefined);
    try {
      await api.resolveGate(gate.gateId, approved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const risk = gate.risk;
  return (
    <div className="rounded-lg border border-warning-border bg-warning-bg px-4 py-3">
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-4 text-warning-text" strokeWidth={1.5} />
        <span className="text-sm font-medium text-warning-text">
          {gate.kind === "approval" ? "Approval required" : "Tool needs permission"}
        </span>
        {risk !== undefined ? (
          <span className="ml-auto font-mono text-[11px] text-warning-text">risk {risk.toFixed(2)}</span>
        ) : null}
      </div>

      <p className="mt-1.5 text-[13px] text-fg">
        {gate.kind === "approval" ? (
          <>
            Stopped before <span className="font-mono">{gate.node}</span>.
          </>
        ) : (
          <>
            The agent wants to run <span className="font-mono">{gate.node}</span>.
          </>
        )}
      </p>
      {gate.detail ? (
        <pre className="mt-1.5 max-h-32 overflow-auto rounded-md bg-canvas/60 px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap text-fg-muted">
          {gate.detail}
        </pre>
      ) : null}

      <div className="mt-3 flex gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void resolve(true)}>
          Approve
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void resolve(false)}>
          Deny
        </Button>
      </div>
      {error ? <p className="mt-2 text-xs text-danger-text">{error}</p> : null}
    </div>
  );
}
