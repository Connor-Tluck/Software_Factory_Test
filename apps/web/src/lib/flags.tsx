"use client";

/**
 * The factory's control plane, in the browser.
 *
 * Values come from the LaunchDarkly JS SDK when the daemon can hand us an
 * environment id, and are streamed — flipping `swf-run-modes-enabled` in
 * LaunchDarkly changes this UI without a reload. Until that connects (or if the
 * factory project is not set up yet) the daemon's server-side evaluation stands
 * in, and built-in defaults stand in for that. The app is fully usable at every
 * one of those levels; it just becomes less governable.
 */

import {
  DEFAULT_FLAGS,
  FLAG_KEYS,
  normalizeFlags,
  type ControlPlaneStatus,
  type FactoryFlags,
  type FlagSource,
} from "@swf/contracts";
import type { LDClient } from "launchdarkly-js-client-sdk";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";

interface FlagsValue {
  flags: FactoryFlags;
  source: FlagSource;
  status?: ControlPlaneStatus;
  refresh: () => Promise<void>;
}

const FlagsContext = createContext<FlagsValue>({
  flags: DEFAULT_FLAGS,
  source: "defaults",
  refresh: async () => {},
});

export function FlagsProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<FactoryFlags>(DEFAULT_FLAGS);
  const [source, setSource] = useState<FlagSource>("defaults");
  const [status, setStatus] = useState<ControlPlaneStatus>();

  const refresh = useMemo(
    () => async () => {
      try {
        const next = await api.controlPlane();
        setStatus(next);
        // Only step backwards from a live SDK connection if it has gone away.
        setFlags((current) => (next.source === "defaults" && source === "launchdarkly" ? current : next.flags));
        setSource((current) => (current === "launchdarkly" ? current : next.source));
      } catch {
        // The daemon being down is already reported by the app shell.
      }
    },
    [source],
  );

  useEffect(() => {
    void refresh();
    // Intentionally not re-running on `refresh` identity: this is a first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clientId = status?.clientId;

  useEffect(() => {
    if (!clientId) return;
    let client: LDClient | undefined;
    let cancelled = false;

    const apply = (instance: LDClient): void => {
      const all = instance.allFlags();
      setFlags(
        normalizeFlags({
          harnessDefault: all[FLAG_KEYS.harnessDefault],
          runModesEnabled: all[FLAG_KEYS.runModesEnabled],
          commandCenterMaxCells: all[FLAG_KEYS.commandCenterMaxCells],
        }),
      );
      setSource("launchdarkly");
    };

    void (async () => {
      const { initialize } = await import("launchdarkly-js-client-sdk");
      if (cancelled) return;
      client = initialize(
        clientId,
        { kind: "user", key: "swf-factory-ui", name: "Software Factory UI" },
        // The daemon owns telemetry for runs; the UI reading its own config is
        // not an analytics event worth sending.
        { sendEvents: false, diagnosticOptOut: true },
      );
      client.on("ready", () => client && apply(client));
      client.on("change", () => client && apply(client));
    })();

    return () => {
      cancelled = true;
      void client?.close();
    };
  }, [clientId]);

  const value = useMemo<FlagsValue>(() => ({ flags, source, status, refresh }), [flags, source, status, refresh]);
  return <FlagsContext.Provider value={value}>{children}</FlagsContext.Provider>;
}

export function useFlags(): FlagsValue {
  return useContext(FlagsContext);
}
