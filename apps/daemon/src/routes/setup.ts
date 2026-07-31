import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { saveCredentialsSchema } from "@swf/contracts";
import { bus } from "../bus.js";
import { saveCredentials } from "../config.js";
import { VENDOR_ROOT } from "../paths.js";
import { readSetupStatus } from "../setup.js";
import { listEvents } from "../store.js";
import { streamChannel } from "./events.js";

/**
 * Provisioning progress rides the same event bus as runs, on a reserved channel.
 * `events.task_id` carries no foreign key precisely so system channels like this
 * one can exist alongside tasks and reuse the replay and streaming machinery.
 */
const SETUP_CHANNEL = "system:setup";

/**
 * Provisioning writes only to LaunchDarkly, so it is gated on the LaunchDarkly
 * credentials alone rather than on everything a *run* needs. Requiring the agent
 * provider key here would block the natural setup order — stand up the factory
 * project first, add the key that executes agents second.
 */
const PROVISION_CREDENTIALS = ["LD_API_KEY", "LD_PROJECT_KEY", "LD_APP_PROJECT_KEY"] as const;

let bootstrapRunning = false;

export function registerSetupRoutes(app: Hono): void {
  app.get("/setup/status", async (c) => c.json(await readSetupStatus()));

  app.post("/setup/credentials", async (c) => {
    const { values } = saveCredentialsSchema.parse(await c.req.json());
    const applied = saveCredentials(values);
    return c.json({ applied, status: await readSetupStatus() });
  });

  app.get("/setup/events", (c) =>
    streamChannel(c, SETUP_CHANNEL, Number(c.req.query("fromSeq") ?? "0") || 0, true),
  );

  app.get("/setup/log", (c) => c.json({ events: listEvents(SETUP_CHANNEL, 0) }));

  /**
   * Run AutoFactory's own provisioning script against the configured factory
   * project. This is deliberately the upstream script rather than a
   * reimplementation, so the AI configs, tools, graph, and control flags it
   * creates always match the vendored config the chain will read back.
   */
  app.post("/setup/bootstrap", (c) => {
    if (bootstrapRunning) throw new HTTPException(409, { message: "Provisioning is already running." });

    const script = join(VENDOR_ROOT, "bootstrap", "create.mjs");
    if (!existsSync(script)) {
      throw new HTTPException(500, {
        message: `Could not find ${script}. The vendor/autofactory submodule may not be checked out — run \`git submodule update --init\`.`,
      });
    }
    // Upstream has shipped a syntax error in this script before, which surfaces
    // as an inscrutable stack trace mid-provisioning. Fail fast with a pointer
    // to our patch instead.
    const parseCheck = spawnSync(process.execPath, ["--check", script], { encoding: "utf8" });
    if (parseCheck.status !== 0) {
      throw new HTTPException(500, {
        message: `${script} does not parse, so provisioning cannot run. Apply the vendored fixes in patches/ (see patches/README.md). Node reported: ${(parseCheck.stderr || "").trim().split("\n")[2] ?? "syntax error"}`,
      });
    }

    const missing = PROVISION_CREDENTIALS.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      throw new HTTPException(400, {
        message: `Set ${missing.join(", ")} before provisioning.`,
      });
    }

    bootstrapRunning = true;
    const emit = (level: "info" | "warn" | "error", message: string): void => {
      bus.emit(SETUP_CHANNEL, undefined, { type: "log", level, message });
    };

    // The script runs `npm run build` unless these two dist files already exist,
    // and that full build fails here: the submodule's beacon and VS Code packages
    // need type deps we deliberately do not install. Building just the two
    // projects it actually imports keeps it on the happy path.
    const prebuild = spawnSync(
      "npx",
      [
        "tsc",
        "-b",
        join(VENDOR_ROOT, "packages", "shared"),
        join(VENDOR_ROOT, "packages", "config-bridge"),
      ],
      { cwd: VENDOR_ROOT, encoding: "utf8" },
    );
    if (prebuild.status !== 0) {
      bootstrapRunning = false;
      throw new HTTPException(500, {
        message: `Could not build the AutoFactory config bridge: ${(prebuild.stderr || prebuild.stdout || "").trim().slice(0, 500)}`,
      });
    }

    emit("info", `Provisioning factory project '${process.env.LD_PROJECT_KEY}'…`);
    const child = spawn(process.execPath, [script], { cwd: VENDOR_ROOT, env: process.env });

    // Line-buffered: the script's own progress output is the most useful thing
    // to show, and it is written for humans already.
    const relay = (level: "info" | "error") => {
      let buffer = "";
      return (chunk: Buffer): void => {
        buffer += chunk.toString();
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim()) emit(level, line.trimEnd());
        }
      };
    };
    child.stdout.on("data", relay("info"));
    child.stderr.on("data", relay("error"));

    child.on("error", (error) => {
      bootstrapRunning = false;
      emit("error", `Could not start provisioning: ${error.message}`);
    });
    child.on("close", (code) => {
      bootstrapRunning = false;
      if (code === 0) emit("info", "Provisioning finished. Re-checking readiness…");
      else emit("error", `Provisioning exited with code ${code}.`);
      bus.emit(SETUP_CHANNEL, undefined, {
        type: "run.finished",
        runId: "bootstrap",
        outcome: code === 0 ? "completed" : "error",
      });
    });

    return c.json({ started: true });
  });
}
