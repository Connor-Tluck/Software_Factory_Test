#!/usr/bin/env node
/**
 * Daemon entry point.
 *
 * Binds 127.0.0.1 only. Nothing here is reachable from another machine, which is
 * what makes it acceptable for this process to hold filesystem access, git
 * write access, and LaunchDarkly API credentials on the user's behalf.
 */

import { serve } from "@hono/node-server";
import { DEFAULT_DAEMON_PORT } from "@swf/contracts";
import { loadConfig, loadDotEnvUpwards, REQUIRED_CREDENTIALS } from "./config.js";
import { registerHarness, stopAllRuns } from "./runner.js";
import { claudeHarness } from "./harness/claude.js";
import { autoFactoryHarness } from "./harness/autofactory.js";
import { createServer } from "./server.js";
import { reconcileOrphanedRuns } from "./store.js";

const HOST = "127.0.0.1";

function main(): void {
  const envFiles = loadDotEnvUpwards();
  const { token } = loadConfig();

  const orphans = reconcileOrphanedRuns();

  registerHarness(claudeHarness);
  registerHarness(autoFactoryHarness);

  const port = Number(process.env.SWF_DAEMON_PORT ?? DEFAULT_DAEMON_PORT);
  const app = createServer();

  // The LaunchDarkly SDK is shared across concurrent runs, so it is closed once
  // on shutdown rather than per run — a per-run close would break sibling runs.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void shutdown();
    });
  }

  serve({ fetch: app.fetch, hostname: HOST, port }, (info) => {
    console.log(`swf-daemon listening on http://${HOST}:${info.port}`);
    console.log(envFiles.length > 0 ? `env loaded from ${envFiles.join(", ")}` : "no .env file found");
    // Keyed off what is actually in the environment, not off which file was
    // found: credentials exported by the shell are just as valid, and the
    // wizard's own store is not a repo `.env`.
    const missing = REQUIRED_CREDENTIALS.filter(
      (credential) => credential.required && !process.env[credential.key],
    ).map((credential) => credential.key);
    if (missing.length > 0) {
      console.log(`missing credentials: ${missing.join(", ")} — finish setup at /setup`);
    }
    if (orphans > 0) {
      console.log(`reconciled ${orphans} run(s) left running by a previous process`);
    }
    // Printed so a human can pair a client manually; the Next.js server reads
    // the same value straight from ~/.ldfactory/config.json.
    console.log(`token: ${token.slice(0, 6)}… (full value in ~/.ldfactory/config.json)`);
  });
}

async function shutdown(): Promise<void> {
  stopAllRuns();
  try {
    const { closeLdSdk } = await import("@auto-factory/shared");
    await closeLdSdk();
  } catch {
    // The SDK may never have been initialized; there is nothing to flush.
  }
  process.exit(0);
}

main();
