/**
 * The factory's own control plane.
 *
 * Every policy decision in this app is a LaunchDarkly flag in the factory
 * project, evaluated at run time rather than compiled in. The tool that ships
 * software with feature flags is itself governed by feature flags, which is both
 * the honest way to build it and the whole demo.
 *
 * Definitions live here because two sides need them: the daemon provisions the
 * flags and evaluates them server-side as a fallback, and the browser reads them
 * live through the LaunchDarkly JS SDK.
 */

import type { HarnessKind, RunMode } from "./models.js";

export const FLAG_KEYS = {
  harnessDefault: "swf-harness-default",
  runModesEnabled: "swf-run-modes-enabled",
  commandCenterMaxCells: "swf-command-center-max-cells",
} as const;

export interface FactoryFlags {
  /** Which harness a new task starts on. */
  harnessDefault: HarnessKind;
  /** Which execution targets are offered. Turning one off hides it everywhere. */
  runModesEnabled: Record<RunMode, boolean>;
  /** Ceiling on Command Center cells, so a 3×3 grid can be held back. */
  commandCenterMaxCells: number;
}

export const DEFAULT_FLAGS: FactoryFlags = {
  harnessDefault: "claude",
  runModesEnabled: { local: true, worktree: true, cloud: true },
  commandCenterMaxCells: 9,
};

/**
 * Where the values in hand actually came from. Worth showing in the UI: "these
 * are defaults because nothing is wired up yet" and "these are live from
 * LaunchDarkly" should never look the same.
 */
export type FlagSource = "defaults" | "daemon" | "launchdarkly";

export interface ControlPlaneStatus {
  /** Environment id for the LD JS SDK. Absent means fall back to `flags`. */
  clientId?: string;
  projectKey?: string;
  environmentKey?: string;
  /** Server-evaluated values, used until (or unless) the browser SDK connects. */
  flags: FactoryFlags;
  source: FlagSource;
  /** Which of the swf-* flags exist in the factory project. */
  provisioned: Record<keyof typeof FLAG_KEYS, boolean>;
  reason?: string;
}

/** Coerce whatever LaunchDarkly serves into a usable shape. */
export function normalizeFlags(raw: Partial<Record<keyof FactoryFlags, unknown>>): FactoryFlags {
  const harness = raw.harnessDefault;
  const modes = raw.runModesEnabled;
  const cells = Number(raw.commandCenterMaxCells);

  const runModesEnabled = { ...DEFAULT_FLAGS.runModesEnabled };
  if (modes && typeof modes === "object") {
    for (const mode of ["local", "worktree", "cloud"] as RunMode[]) {
      const value = (modes as Record<string, unknown>)[mode];
      if (typeof value === "boolean") runModesEnabled[mode] = value;
    }
  }

  return {
    harnessDefault: harness === "autofactory" || harness === "claude" ? harness : DEFAULT_FLAGS.harnessDefault,
    runModesEnabled,
    // A grid needs at least one cell, and the UI only lays out up to nine.
    commandCenterMaxCells: Number.isFinite(cells)
      ? Math.min(9, Math.max(1, Math.round(cells)))
      : DEFAULT_FLAGS.commandCenterMaxCells,
  };
}
