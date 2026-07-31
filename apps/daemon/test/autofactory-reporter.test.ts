import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { FactoryEvent } from "@swf/contracts";
import type { WalkEvent } from "@auto-factory/shared";

process.env.SWF_HOME = mkdtempSync(join(tmpdir(), "swf-test-"));
process.env.LD_BASE_URL = "https://app.launchdarkly.com";

const { createWalkReporter } = await import("../src/harness/autofactory.js");

function capture(): { events: FactoryEvent[]; emit: (event: FactoryEvent) => void } {
  const events: FactoryEvent[] = [];
  return { events, emit: (event) => events.push(event) };
}

function reporter(sink: ReturnType<typeof capture>, onTags: (tags: Record<string, string>) => void = () => {}) {
  return createWalkReporter({ emit: sink.emit, appProjectKey: "my-app", onTags });
}

test("a node start becomes a titled step rather than a raw config key", () => {
  const sink = capture();
  reporter(sink)({ type: "node-start", configKey: "autofactory-research-planner", index: 0 } as WalkEvent);

  assert.deepEqual(sink.events, [
    { type: "step.started", key: "autofactory-research-planner", index: 0, title: "Research & plan" },
  ]);
});

test("an unrecognized agent falls back to its key instead of rendering blank", () => {
  const sink = capture();
  reporter(sink)({ type: "node-start", configKey: "partner-custom-agent", index: 2 } as WalkEvent);

  assert.equal((sink.events[0] as { title: string }).title, "partner-custom-agent");
});

test("a completed node reports its tags, surfaces LD resources, and invalidates the diff", () => {
  const sink = capture();
  const seen: Record<string, string>[] = [];
  reporter(sink, (tags) => seen.push(tags))({
    type: "node-complete",
    configKey: "autofactory-metrics-author",
    index: 3,
    run: {
      configKey: "autofactory-metrics-author",
      status: "ok",
      output: "done",
      tags: { flag_key: "release-checkout", metric_keys: "checkout-latency, checkout-errors", risk_score: "0.42" },
    },
  } as WalkEvent);

  const types = sink.events.map((event) => event.type);
  assert.deepEqual(types, ["step.finished", "ld.resource", "ld.resource", "ld.resource", "diff.changed"]);

  const resources = sink.events.filter((event) => event.type === "ld.resource");
  assert.deepEqual(
    resources.map((event) => [event.kind, event.key]),
    [
      ["flag", "release-checkout"],
      ["metric", "checkout-latency"],
      ["metric", "checkout-errors"],
    ],
  );
  // Links must point at the app project, never the factory project.
  assert.equal(resources[0]?.url, "https://app.launchdarkly.com/my-app/~/features/release-checkout");

  // The gate needs the risk score, which only arrives via accumulated tags.
  assert.equal(seen[0]?.risk_score, "0.42");
});

test("a failed deterministic check is reported as an error, not a passing note", () => {
  const sink = capture();
  reporter(sink)({
    type: "node-verified",
    verification: {
      node: "autofactory-flag-implementer",
      ok: false,
      passed: [],
      failures: [{ name: "flag_exists", detail: "flag 'release-checkout' was not found in my-app" }],
    },
  } as WalkEvent);

  const [event] = sink.events;
  assert.equal(event?.type, "log");
  assert.equal((event as { level: string }).level, "error");
  assert.match((event as { message: string }).message, /flag_exists.*was not found/);
});

test("a stall names the node and the routing tag that was never produced", () => {
  const sink = capture();
  reporter(sink)({
    type: "stalled",
    stall: {
      node: "autofactory-research-planner",
      tags: {},
      unmet: [{ target: "autofactory-manifest-steward", requireMissing: { needs_flag: "true" } }],
    },
  } as WalkEvent);

  const message = (sink.events[0] as { message: string }).message;
  assert.match(message, /autofactory-research-planner/);
  assert.match(message, /needs_flag=true/);
  assert.match(message, /did not run/);
});

test("halting at a gate says plainly that nothing downstream was created", () => {
  const sink = capture();
  reporter(sink)({ type: "awaiting-approval", node: "autofactory-flag-implementer" } as WalkEvent);

  const message = (sink.events[0] as { message: string }).message;
  assert.match(message, /Flag implementation/);
  assert.match(message, /Nothing was created/);
});
