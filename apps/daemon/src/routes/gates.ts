import { resolveGateSchema } from "@swf/contracts";
import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { resolveGate } from "../runner.js";
import { getGate, listOpenGates } from "../store.js";

export function registerGateRoutes(app: Hono): void {
  app.get("/tasks/:id/gates", (c) => c.json({ gates: listOpenGates(c.req.param("id")) }));

  /**
   * Settle a blocked run. The gate's promise is held in memory by the runner, so
   * a gate that outlived its process cannot be answered — it is reported as
   * expired rather than silently accepted.
   */
  app.post("/gates/:gateId", async (c) => {
    const gateId = c.req.param("gateId");
    const gate = getGate(gateId);
    if (!gate) throw new HTTPException(404, { message: "Unknown gate." });
    if (gate.resolvedAt) throw new HTTPException(409, { message: "Gate already resolved." });

    const { approved } = resolveGateSchema.parse(await c.req.json());
    if (!resolveGate(gateId, approved)) {
      throw new HTTPException(410, {
        message: "This gate's run is no longer active — re-run the task to continue.",
      });
    }
    return c.json({ ok: true, approved });
  });
}
