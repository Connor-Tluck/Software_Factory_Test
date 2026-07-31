/**
 * Daemon-local state and credentials.
 *
 * Everything lives under `~/.ldfactory` so the web app never needs filesystem
 * access and no secret ever reaches the browser: the Next.js server reads the
 * pairing token from this directory and proxies on the client's behalf.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const SWF_HOME = process.env.SWF_HOME
  ? resolve(process.env.SWF_HOME)
  : join(homedir(), ".ldfactory");

export const WORKTREES_DIR = join(SWF_HOME, "worktrees");
export const DB_PATH = join(SWF_HOME, "factory.db");
const CONFIG_PATH = join(SWF_HOME, "config.json");
/** Credentials saved through the setup wizard, so they survive a restart. */
const ENV_PATH = join(SWF_HOME, ".env");

export interface DaemonConfig {
  /** Shared secret the Next.js proxy must present. Generated on first boot. */
  token: string;
}

export function ensureHome(): void {
  mkdirSync(SWF_HOME, { recursive: true });
  mkdirSync(WORKTREES_DIR, { recursive: true });
}

export function loadConfig(): DaemonConfig {
  ensureHome();
  if (existsSync(CONFIG_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Partial<DaemonConfig>;
      if (parsed.token) return { token: parsed.token };
    } catch {
      // Corrupt config is not worth failing a boot over — regenerate below.
    }
  }
  const config: DaemonConfig = { token: randomBytes(24).toString("hex") };
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return config;
}

/**
 * Persist credentials from the setup wizard and apply them immediately.
 *
 * Written to `~/.ldfactory/.env` at 0600 rather than into the repo, so keys are
 * never at risk of being committed. Applying to `process.env` in the same call
 * is what lets readiness go green without restarting the daemon.
 */
export function saveCredentials(values: Record<string, string>): string[] {
  ensureHome();
  const allowed = new Set<string>(REQUIRED_CREDENTIALS.map((credential) => credential.key));
  allowed.add("LD_BASE_URL");

  const existing = existsSync(ENV_PATH) ? parseEnvFile(readFileSync(ENV_PATH, "utf8")) : {};
  const applied: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.has(key)) continue;
    const trimmed = value.trim();
    if (trimmed) {
      existing[key] = trimmed;
      process.env[key] = trimmed;
    } else {
      delete existing[key];
      delete process.env[key];
    }
    applied.push(key);
  }

  const body = Object.entries(existing)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  writeFileSync(ENV_PATH, `${body}\n`, { mode: 0o600 });
  return applied;
}

/**
 * Load `.env` into `process.env` without overriding anything already set.
 *
 * The AutoFactory core reads its five credentials straight off `process.env`,
 * so they have to be in place before the first graph walk. `~/.ldfactory/.env`
 * is read first, then the nearest repo `.env`, so a real shell variable always
 * wins over stored state.
 *
 * Returns every file applied, in precedence order, so boot can report what is
 * actually in effect rather than guessing from one of the two locations.
 */
export function loadDotEnvUpwards(startDir = process.cwd(), levels = 4): string[] {
  const loaded: string[] = [];
  if (existsSync(ENV_PATH)) {
    applyEnvFile(ENV_PATH);
    loaded.push(ENV_PATH);
  }

  let dir = resolve(startDir);
  for (let i = 0; i <= levels; i++) {
    const candidate = join(dir, ".env");
    if (existsSync(candidate)) {
      applyEnvFile(candidate);
      loaded.push(candidate);
      break;
    }
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return loaded;
}

function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[line.slice(0, eq).trim()] = value;
  }
  return values;
}

function applyEnvFile(path: string): void {
  for (const [key, value] of Object.entries(parseEnvFile(readFileSync(path, "utf8")))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/** The five credentials the AutoFactory chain needs, plus what each unlocks. */
export const REQUIRED_CREDENTIALS = [
  {
    key: "LD_SDK_KEY",
    label: "Factory server SDK key",
    description: "Reads the agent graph, AI configs, and operational flags from the factory project.",
    required: true,
  },
  {
    key: "LD_API_KEY",
    label: "LaunchDarkly API token",
    description: "Creates flags and metrics in the app project. Needs write access to both projects.",
    required: true,
  },
  {
    key: "LD_PROJECT_KEY",
    label: "Factory project key",
    description: "The control plane — holds the agent configs and graph. Agents never write here.",
    required: true,
  },
  {
    key: "LD_APP_PROJECT_KEY",
    label: "App project key",
    description: "The data plane — where agents create flags and metrics. Confines a run's blast radius.",
    required: true,
  },
  {
    key: "ANTHROPIC_API_KEY",
    label: "Anthropic API key",
    description: "Executes the agents. Local and worktree runs are pinned to this provider.",
    required: true,
  },
  {
    key: "GITHUB_TOKEN",
    label: "GitHub token",
    description: "Optional. Enables pull request creation, review comments, and cloud handoff.",
    required: false,
  },
] as const;
