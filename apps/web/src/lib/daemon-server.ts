/**
 * Server-only daemon access.
 *
 * The pairing token is read from `~/.ldfactory/config.json` here, on the Next.js
 * server, and never sent to the browser. Every client call goes through the
 * proxy in `app/api/daemon`, so a compromised page cannot talk to the daemon
 * directly or read a credential out of the bundle.
 */

import "server-only";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const DEFAULT_PORT = 4319;

export function daemonBaseUrl(): string {
  const port = process.env.SWF_DAEMON_PORT ?? String(DEFAULT_PORT);
  return process.env.SWF_DAEMON_URL ?? `http://127.0.0.1:${port}`;
}

function homeDir(): string {
  return process.env.SWF_HOME ? resolve(process.env.SWF_HOME) : join(homedir(), ".ldfactory");
}

export function daemonToken(): string | undefined {
  try {
    const raw = readFileSync(join(homeDir(), "config.json"), "utf8");
    const parsed = JSON.parse(raw) as { token?: string };
    return parsed.token;
  } catch {
    // The daemon has not booted yet, so there is no token to pair with.
    return undefined;
  }
}

export class DaemonUnavailableError extends Error {}

/**
 * Call the daemon from a server component or route handler. Errors carry the
 * daemon's own message, because "flag creation needs LD_API_KEY" is far more
 * useful to surface than a generic 500.
 */
export async function daemonFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = daemonToken();
  if (!token) {
    throw new DaemonUnavailableError(
      "The local agent daemon is not running. Start it with `npm run dev:daemon`.",
    );
  }
  try {
    return await fetch(`${daemonBaseUrl()}${path}`, {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });
  } catch (error) {
    // A client that navigated away is not a daemon failure; let it propagate so
    // the route handler does not report the daemon as down.
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new DaemonUnavailableError(
      `Could not reach the daemon at ${daemonBaseUrl()} — is it running? (${
        error instanceof Error ? error.message : String(error)
      })`,
    );
  }
}

export async function daemonJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await daemonFetch(path, init);
  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string });
  if (!response.ok) {
    throw new Error(parsed.error ?? `Daemon returned ${response.status} for ${path}`);
  }
  return parsed;
}
