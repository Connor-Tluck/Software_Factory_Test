/**
 * The factory's own flags.
 *
 * The daemon does three things here: finds the environment id the browser SDK
 * needs, evaluates the flags server-side so the UI has real values before (or
 * without) a browser SDK connection, and provisions the flags into the factory
 * project on request.
 */

import {
  DEFAULT_FLAGS,
  FLAG_KEYS,
  normalizeFlags,
  type ControlPlaneStatus,
  type FactoryFlags,
} from "@swf/contracts";
import { LdClient, targetConnection } from "@auto-factory/shared";

/** Environment the UI is governed from. Production unless told otherwise. */
const ENVIRONMENT_KEY = process.env.SWF_ENVIRONMENT || "production";

/**
 * The context flags are evaluated against.
 *
 * A single stable key rather than per-user contexts: this is one developer's
 * local factory, and the interesting targeting dimension is the installation,
 * not who is sitting in front of it.
 */
export const factoryContext = {
  kind: "user" as const,
  key: "swf-factory-ui",
  name: "Software Factory UI",
};

interface EnvironmentResponse {
  _id?: string;
  /** The client-side id, which is what the JS SDK initializes with. */
  apiKey?: string;
  key?: string;
  name?: string;
}

let cachedClientId: { value?: string; at: number } | undefined;
const CLIENT_ID_TTL_MS = 5 * 60_000;

/**
 * Find the client-side id for the factory environment.
 *
 * Discovering it through the API rather than asking for a sixth secret: the
 * setup floor for this app is already high, and the API token we have is
 * sufficient. `LD_CLIENT_ID` still wins if it is set.
 */
async function resolveClientId(): Promise<string | undefined> {
  if (process.env.LD_CLIENT_ID) return process.env.LD_CLIENT_ID;
  if (!process.env.LD_API_KEY || !process.env.LD_PROJECT_KEY) return undefined;
  if (cachedClientId && Date.now() - cachedClientId.at < CLIENT_ID_TTL_MS) return cachedClientId.value;

  try {
    const client = new LdClient(targetConnection());
    const response = await client.request<EnvironmentResponse>({
      path: `/api/v2/projects/${encodeURIComponent(process.env.LD_PROJECT_KEY)}/environments/${encodeURIComponent(ENVIRONMENT_KEY)}`,
    });
    // `_id` is the environment id the JS SDK wants; `apiKey` here is the SDK key.
    cachedClientId = { value: response.data._id, at: Date.now() };
    return cachedClientId.value;
  } catch {
    cachedClientId = { value: undefined, at: Date.now() };
    return undefined;
  }
}

/** Evaluate the flags with the server SDK the chain already uses. */
async function evaluateServerSide(): Promise<FactoryFlags | undefined> {
  if (!process.env.LD_SDK_KEY) return undefined;
  try {
    const { getLdSdk } = await import("@auto-factory/shared");
    const { ldClient } = await getLdSdk();
    const [harnessDefault, runModesEnabled, commandCenterMaxCells] = await Promise.all([
      ldClient.variation(FLAG_KEYS.harnessDefault, factoryContext, DEFAULT_FLAGS.harnessDefault),
      ldClient.variation(FLAG_KEYS.runModesEnabled, factoryContext, DEFAULT_FLAGS.runModesEnabled),
      ldClient.variation(FLAG_KEYS.commandCenterMaxCells, factoryContext, DEFAULT_FLAGS.commandCenterMaxCells),
    ]);
    return normalizeFlags({ harnessDefault, runModesEnabled, commandCenterMaxCells });
  } catch {
    return undefined;
  }
}

async function readProvisioned(): Promise<ControlPlaneStatus["provisioned"]> {
  const provisioned = { harnessDefault: false, runModesEnabled: false, commandCenterMaxCells: false };
  if (!process.env.LD_API_KEY || !process.env.LD_PROJECT_KEY) return provisioned;

  const client = new LdClient(targetConnection());
  const project = encodeURIComponent(process.env.LD_PROJECT_KEY);
  await Promise.all(
    (Object.keys(FLAG_KEYS) as (keyof typeof FLAG_KEYS)[]).map(async (name) => {
      try {
        await client.request({ path: `/api/v2/flags/${project}/${FLAG_KEYS[name]}` });
        provisioned[name] = true;
      } catch {
        provisioned[name] = false;
      }
    }),
  );
  return provisioned;
}

export async function readControlPlane(): Promise<ControlPlaneStatus> {
  const [clientId, serverFlags, provisioned] = await Promise.all([
    resolveClientId(),
    evaluateServerSide(),
    readProvisioned(),
  ]);

  const status: ControlPlaneStatus = {
    clientId,
    projectKey: process.env.LD_PROJECT_KEY,
    environmentKey: ENVIRONMENT_KEY,
    flags: serverFlags ?? DEFAULT_FLAGS,
    source: serverFlags ? "daemon" : "defaults",
    provisioned,
  };

  if (!process.env.LD_PROJECT_KEY) status.reason = "No factory project configured yet — using built-in defaults.";
  else if (!clientId) {
    status.reason = `Could not resolve the '${ENVIRONMENT_KEY}' environment id, so the browser SDK cannot connect. Values are evaluated by the daemon instead.`;
  } else if (Object.values(provisioned).some((exists) => !exists)) {
    status.reason = "Some swf-* flags do not exist yet in the factory project — those fall back to defaults.";
  }
  return status;
}

/**
 * Flag definitions, kept next to the code that reads them.
 *
 * `clientSideAvailability.usingEnvironmentId` is the load-bearing detail: without
 * it the JS SDK cannot see these flags at all, and the browser silently falls
 * back to defaults with nothing to explain why.
 */
const FLAG_DEFINITIONS = [
  {
    key: FLAG_KEYS.harnessDefault,
    name: "SWF: default harness",
    description: "Which execution harness a new task starts on in the Software Factory UI.",
    variations: [
      { value: "claude", name: "Agent (Claude Agent SDK)" },
      { value: "autofactory", name: "AutoFactory chain" },
    ],
  },
  {
    key: FLAG_KEYS.runModesEnabled,
    name: "SWF: enabled run modes",
    description: "Which execution targets the Software Factory offers. A disabled mode disappears from the UI.",
    variations: [
      { value: { local: true, worktree: true, cloud: true }, name: "All modes" },
      { value: { local: true, worktree: true, cloud: false }, name: "No cloud" },
      { value: { local: false, worktree: true, cloud: false }, name: "Worktree only" },
    ],
  },
  {
    key: FLAG_KEYS.commandCenterMaxCells,
    name: "SWF: Command Center cell ceiling",
    description: "Maximum number of concurrent agent cells the Command Center grid will lay out.",
    variations: [
      { value: 9, name: "3×3" },
      { value: 4, name: "2×2" },
      { value: 1, name: "Single" },
    ],
  },
] as const;

export interface ProvisionResult {
  created: string[];
  existing: string[];
}

/**
 * Create any missing swf-* flags in the factory project.
 *
 * Idempotent by treating 409 as success, so re-running after adding a flag
 * definition provisions only the new one.
 */
export async function provisionControlPlaneFlags(): Promise<ProvisionResult> {
  if (!process.env.LD_API_KEY || !process.env.LD_PROJECT_KEY) {
    throw new Error("Set LD_API_KEY and LD_PROJECT_KEY before provisioning the control plane.");
  }

  const client = new LdClient(targetConnection());
  const project = encodeURIComponent(process.env.LD_PROJECT_KEY);
  const created: string[] = [];
  const existing: string[] = [];

  for (const definition of FLAG_DEFINITIONS) {
    const response = await client.request<{ key?: string }>({
      method: "POST",
      path: `/api/v2/flags/${project}`,
      okStatuses: [409],
      body: {
        key: definition.key,
        name: definition.name,
        description: definition.description,
        variations: definition.variations,
        // Serve the first variation both on and off: the default state of the
        // factory must not depend on whether someone remembered to turn a flag on.
        defaults: { onVariation: 0, offVariation: 0 },
        clientSideAvailability: { usingEnvironmentId: true, usingMobileKey: false },
        tags: ["software-factory", "control-plane"],
        temporary: false,
      },
    });
    if (response.status === 409) existing.push(definition.key);
    else created.push(definition.key);
  }

  cachedClientId = undefined;
  return { created, existing };
}
