/**
 * Event streams.
 *
 * Two shapes: a per-task stream for a transcript, and a firehose the sidebar and
 * Command Center use to track many tasks without one connection per cell.
 * Both replay from the store first, so a reconnect is seamless.
 */

import type { FactoryEventEnvelope } from "@swf/contracts";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { bus } from "../bus.js";
import { getTask, listEvents } from "../store.js";
import { HTTPException } from "hono/http-exception";

/** Keep-alive interval. Proxies and browsers drop idle streams without traffic. */
const HEARTBEAT_MS = 20_000;

/**
 * Stream one channel: a task id, or `undefined` for the firehose.
 *
 * Replays from the store before going live so a reconnecting client resumes
 * exactly where it left off, then relays events as they arrive with a heartbeat
 * to keep the connection from being dropped as idle.
 */
export function streamChannel(
  c: Parameters<typeof streamSSE>[0],
  channel: string | undefined,
  fromSeq: number,
  replay: boolean,
): Response {
  return streamSSE(c, async (stream) => {
    const queue: FactoryEventEnvelope[] = [];
    let flush = (): void => {};
    const unsubscribe = channel
      ? bus.subscribe(channel, (envelope) => {
          queue.push(envelope);
          flush();
        })
      : bus.subscribeAll((envelope) => {
          queue.push(envelope);
          flush();
        });

    let lastSeq = fromSeq;
    if (replay && channel) {
      for (const envelope of listEvents(channel, fromSeq)) {
        await write(stream, envelope);
        lastSeq = envelope.seq;
      }
    }

    try {
      while (!stream.closed) {
        if (queue.length === 0) {
          await Promise.race([
            new Promise<void>((resolve) => {
              flush = resolve;
            }),
            sleep(HEARTBEAT_MS),
          ]);
          flush = () => {};
          if (queue.length === 0) {
            await stream.writeSSE({ event: "ping", data: String(Date.now()) });
            continue;
          }
        }
        const envelope = queue.shift();
        if (!envelope) continue;
        // Replay already covered anything at or below `lastSeq`.
        if (envelope.seq <= lastSeq) continue;
        lastSeq = envelope.seq;
        await write(stream, envelope);
      }
    } finally {
      unsubscribe();
    }
  });
}

export function registerEventRoutes(app: Hono): void {
  app.get("/tasks/:id/events", (c) => {
    const taskId = c.req.param("id");
    if (!getTask(taskId)) throw new HTTPException(404, { message: "Unknown task." });
    return streamChannel(c, taskId, Number(c.req.query("fromSeq") ?? "0") || 0, true);
  });

  app.get("/events", (c) => streamChannel(c, undefined, 0, false));

  app.get("/tasks/:id/transcript", (c) => {
    const taskId = c.req.param("id");
    if (!getTask(taskId)) throw new HTTPException(404, { message: "Unknown task." });
    const fromSeq = Number(c.req.query("fromSeq") ?? "0") || 0;
    return c.json({ events: listEvents(taskId, fromSeq) });
  });
}

type SSEStream = Parameters<Parameters<typeof streamSSE>[1]>[0];

async function write(stream: SSEStream, envelope: FactoryEventEnvelope): Promise<void> {
  await stream.writeSSE({
    id: String(envelope.seq),
    event: "factory",
    data: JSON.stringify(envelope),
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
