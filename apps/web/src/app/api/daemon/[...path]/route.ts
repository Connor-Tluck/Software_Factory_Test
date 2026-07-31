/**
 * The token-holding proxy.
 *
 * Everything the browser does reaches the daemon through here. Streaming
 * responses are passed through untouched so Server-Sent Events arrive event by
 * event rather than in one buffered lump at the end of a run.
 */

import { DaemonUnavailableError, daemonFetch } from "@/lib/daemon-server";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

function hostnameOf(value: string | null, prefix = ""): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(`${prefix}${value}`).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return undefined;
  }
}

/**
 * Refuse anything that is not this app talking to itself.
 *
 * This route holds the pairing token, so every request that reaches it is an
 * authenticated one — without this check any page the user has open could drive
 * the daemon, and starting a run is a side effect an attacker gets even though
 * the cross-origin response is unreadable to them. The `Host` check is what
 * stops a name the attacker controls from resolving to loopback and satisfying
 * the same-origin test. A caller sending none of these headers is a local
 * script rather than a page, and the daemon is loopback-only, so it is left
 * alone.
 */
function isSameOrigin(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;

  const host = hostnameOf(request.headers.get("host"), "http://");
  if (host && !LOOPBACK.has(host)) return false;

  const origin = hostnameOf(request.headers.get("origin"));
  if (!origin) return true;
  return LOOPBACK.has(origin) && (!host || origin === host);
}

async function forward(request: NextRequest, context: Context): Promise<Response> {
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin requests to the daemon are refused." }, { status: 403 });
  }

  const { path } = await context.params;
  const search = request.nextUrl.search;
  const target = `/${path.join("/")}${search}`;

  const method = request.method;
  const body = method === "GET" || method === "HEAD" ? undefined : await request.text();

  try {
    const upstream = await daemonFetch(target, {
      method,
      ...(body ? { body } : {}),
      headers: { "Content-Type": request.headers.get("Content-Type") ?? "application/json" },
      // Forwarding the abort means closing a tab tears down the upstream stream
      // too, instead of leaving a subscriber alive in the daemon for every
      // event-stream connection the browser ever opened.
      signal: request.signal,
    });

    const contentType = upstream.headers.get("Content-Type") ?? "application/json";

    // Event streams are relayed as-is; buffering them would defeat the purpose.
    if (contentType.includes("text/event-stream")) {
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": contentType },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      // The client hung up. There is nobody left to answer.
      return new Response(null, { status: 499 });
    }
    const message = error instanceof Error ? error.message : String(error);
    const status = error instanceof DaemonUnavailableError ? 503 : 500;
    return Response.json({ error: message }, { status });
  }
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const DELETE = forward;
