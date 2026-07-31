import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { provisionControlPlaneFlags, readControlPlane } from "../control-plane.js";

export function registerControlPlaneRoutes(app: Hono): void {
  app.get("/control-plane", async (c) => c.json(await readControlPlane()));

  app.post("/control-plane/provision", async (c) => {
    try {
      const result = await provisionControlPlaneFlags();
      return c.json({ ...result, status: await readControlPlane() });
    } catch (error) {
      throw new HTTPException(400, { message: error instanceof Error ? error.message : String(error) });
    }
  });
}
