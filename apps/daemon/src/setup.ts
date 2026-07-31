/**
 * Readiness checks.
 *
 * The AutoFactory chain resolves its agent graph, instructions, and models from
 * LaunchDarkly at run time, so it does nothing useful until a factory project has
 * been provisioned. Rather than let that surface as a confusing mid-run failure,
 * everything is probed up front and reported as a checklist.
 */

import { join } from "node:path";
import type { CredentialStatus, SetupStatus } from "@swf/contracts";
import {
  LdClient,
  appConnection,
  computeConfigHash,
  extractConfigStamp,
  targetConnection,
} from "@auto-factory/shared";
import { REQUIRED_CREDENTIALS } from "./config.js";
import { VENDOR_ROOT } from "./paths.js";

export const DEFAULT_GRAPH_KEY = process.env.SWF_GRAPH_KEY || "gha-auto-factory";

function credentialStatuses(): CredentialStatus[] {
  return REQUIRED_CREDENTIALS.map((credential) => ({
    key: credential.key,
    label: credential.label,
    description: credential.description,
    required: credential.required,
    present: Boolean(process.env[credential.key]),
  }));
}

interface ProjectProbe {
  key: string;
  name: string;
  reachable: boolean;
}

async function probeProject(client: LdClient, projectKey: string): Promise<ProjectProbe> {
  try {
    const response = await client.request<{ name?: string }>({
      path: `/api/v2/projects/${encodeURIComponent(projectKey)}`,
    });
    return { key: projectKey, name: response.data.name ?? projectKey, reachable: true };
  } catch {
    return { key: projectKey, name: projectKey, reachable: false };
  }
}

/**
 * Compare the committed AutoFactory config against the `[cfg:…]` stamp the
 * bridge writes onto the live graph's description. A mismatch means the project
 * was provisioned from a different version of the config than this checkout
 * carries — a warning, never a hard stop.
 */
function detectConfigDrift(graphDescription: string | undefined): string | undefined {
  const base = join(VENDOR_ROOT, "config", "agentcontrol");
  const local = computeConfigHash({
    aiConfigsDir: join(base, "ai-configs"),
    graphsDir: join(base, "graphs"),
    flagsDir: join(base, "flags"),
    toolsDir: join(base, "tools"),
  });
  if (!local) return undefined;
  const stamp = extractConfigStamp(graphDescription);
  if (stamp === local) return undefined;
  const fix = "run `npm run bridge -- upgrade` from vendor/autofactory to sync your LaunchDarkly configs";
  return stamp
    ? `LaunchDarkly was provisioned from a different config version (project has cfg:${stamp}, this checkout expects cfg:${local}) — ${fix}.`
    : `LaunchDarkly configs pre-date version stamping (no [cfg:…] marker on graph '${DEFAULT_GRAPH_KEY}') — ${fix}.`;
}

export async function readSetupStatus(): Promise<SetupStatus> {
  const credentials = credentialStatuses();
  const problems: string[] = [];

  const missing = credentials.filter((credential) => credential.required && !credential.present);
  for (const credential of missing) {
    problems.push(`${credential.key} is not set — ${credential.description}`);
  }

  const status: SetupStatus = { ready: false, credentials, problems };

  // Without an API key and both project keys there is nothing to probe.
  if (!process.env.LD_API_KEY || !process.env.LD_PROJECT_KEY) return status;

  const factoryClient = new LdClient(targetConnection());
  status.factoryProject = await probeProject(factoryClient, process.env.LD_PROJECT_KEY);
  if (!status.factoryProject.reachable) {
    problems.push(
      `Factory project '${process.env.LD_PROJECT_KEY}' is unreachable — check LD_API_KEY has access to it.`,
    );
  }

  if (process.env.LD_APP_PROJECT_KEY) {
    const appClient = new LdClient(appConnection());
    status.appProject = await probeProject(appClient, process.env.LD_APP_PROJECT_KEY);
    if (!status.appProject.reachable) {
      problems.push(
        `App project '${process.env.LD_APP_PROJECT_KEY}' is unreachable — agents create flags and metrics there.`,
      );
    }
    if (process.env.LD_APP_PROJECT_KEY === process.env.LD_PROJECT_KEY) {
      problems.push(
        "The factory and app projects are the same. Agents must never write to the project that defines them — use two projects.",
      );
    }
  }

  // `getAgentGraph` folds 404 into a non-throwing response, so an absent graph
  // arrives here as a successful call with an empty body. Requiring status 200
  // is what keeps an unprovisioned project from reporting ready and then failing
  // partway through the first walk.
  let graphFound = false;
  try {
    const graph = await factoryClient.getAgentGraph<{ description?: string; edges?: unknown[] }>(
      DEFAULT_GRAPH_KEY,
    );
    if (graph.status === 200) {
      graphFound = true;
      const edges = Array.isArray(graph.data.edges) ? graph.data.edges.length : 0;
      status.graph = { key: DEFAULT_GRAPH_KEY, found: true, nodeCount: edges + 1 };
      status.configDrift = detectConfigDrift(graph.data.description);
    }
  } catch {
    // Unreachable API or bad token: reported as a missing graph below, which is
    // the actionable framing either way.
  }
  if (!graphFound) {
    status.graph = { key: DEFAULT_GRAPH_KEY, found: false, nodeCount: 0 };
    problems.push(
      `Agent graph '${DEFAULT_GRAPH_KEY}' was not found in the factory project — run \`npm run bootstrap\` from vendor/autofactory to provision the agents.`,
    );
  }

  status.problems = problems;
  status.ready = problems.length === 0;
  return status;
}
