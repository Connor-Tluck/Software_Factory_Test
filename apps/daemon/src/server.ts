/**
 * The daemon's HTTP surface.
 *
 * Binds loopback only and requires the pairing token from `~/.ldfactory/config.json`
 * on every route but `/health`. The browser never sees the token: the Next.js
 * server reads it from disk and proxies.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { loadConfig } from "./config.js";
import { registerControlPlaneRoutes } from "./routes/control-plane.js";
import { registerDiffRoutes } from "./routes/diff.js";
import { registerEventRoutes } from "./routes/events.js";
import { registerGateRoutes } from "./routes/gates.js";
import { registerRepoRoutes } from "./routes/repos.js";
import { registerSetupRoutes } from "./routes/setup.js";
import { registerShipRoutes } from "./routes/ship.js";
import { registerTaskRoutes } from "./routes/tasks.js";

export function createServer(): Hono {
  const app = new Hono();
  const { token } = loadConfig();

  app.use(
    "*",
    cors({
      origin: (origin) => (origin?.startsWith("http://localhost") || origin?.startsWith("http://127.0.0.1") ? origin : ""),
      allowHeaders: ["Authorization", "Content-Type"],
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  app.get("/health", (c) => c.json({ ok: true, service: "swf-daemon", version: "0.1.0" }));

  app.use("*", async (c, next) => {
    if (c.req.path === "/health") return next();
    const header = c.req.header("Authorization") ?? "";
    const presented = header.startsWith("Bearer ") ? header.slice(7) : c.req.query("token");
    if (presented !== token) {
      throw new HTTPException(401, { message: "Missing or invalid daemon token." });
    }
    return next();
  });

  registerSetupRoutes(app);
  registerControlPlaneRoutes(app);
  registerRepoRoutes(app);
  registerTaskRoutes(app);
  registerDiffRoutes(app);
  registerShipRoutes(app);
  registerGateRoutes(app);
  registerEventRoutes(app);

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    const message = error instanceof Error ? error.message : String(error);
    return c.json({ error: message }, 500);
  });

  app.notFound((c) => c.json({ error: `No route for ${c.req.method} ${c.req.path}` }, 404));

  return app;
}
