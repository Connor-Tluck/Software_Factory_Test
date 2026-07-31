import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SWF_HOME = mkdtempSync(join(tmpdir(), "swf-test-"));

const { bus } = await import("../src/bus.js");
const { insertRepo, insertTask, listEvents } = await import("../src/store.js");

function seedTask(): string {
  const repo = insertRepo({ name: "demo", path: `/tmp/demo-${Math.random()}`, defaultBranch: "main" });
  return insertTask({ repoId: repo.id, title: "t", prompt: "p", mode: "local", harness: "claude" }).id;
}

test("events are persisted before they are delivered", () => {
  const taskId = seedTask();
  const seen: number[] = [];
  const unsubscribe = bus.subscribe(taskId, (envelope) => {
    // Reading the store from inside the listener proves ordering: a client that
    // reconnects mid-run must never see a gap the live stream already showed.
    assert.ok(listEvents(taskId).some((stored) => stored.seq === envelope.seq));
    seen.push(envelope.seq);
  });

  bus.emit(taskId, "run-1", { type: "message", role: "assistant", text: "hello" });
  bus.emit(taskId, "run-1", { type: "diff.changed", files: ["a.ts"] });
  unsubscribe();
  bus.emit(taskId, "run-1", { type: "log", level: "info", message: "after unsubscribe" });

  assert.equal(seen.length, 2);
  assert.equal(listEvents(taskId).length, 3);
});

test("sequence numbers are monotonic and support resuming from a point", () => {
  const taskId = seedTask();
  for (let i = 0; i < 5; i++) {
    bus.emit(taskId, "run-1", { type: "message.delta", text: String(i) });
  }
  const all = listEvents(taskId);
  const resumed = listEvents(taskId, all[1]!.seq);

  assert.equal(all.length, 5);
  assert.equal(resumed.length, 3);
  assert.deepEqual(
    all.map((envelope) => envelope.seq),
    [...all].sort((a, b) => a.seq - b.seq).map((envelope) => envelope.seq),
  );
});

test("the wildcard channel sees every task's events", () => {
  const first = seedTask();
  const second = seedTask();
  const tasks: string[] = [];
  const unsubscribe = bus.subscribeAll((envelope) => tasks.push(envelope.taskId));

  bus.emit(first, "run-a", { type: "log", level: "info", message: "one" });
  bus.emit(second, "run-b", { type: "log", level: "info", message: "two" });
  unsubscribe();

  assert.deepEqual(tasks, [first, second]);
});

test("a throwing subscriber cannot break delivery to the others", () => {
  const taskId = seedTask();
  let delivered = 0;
  const first = bus.subscribe(taskId, () => {
    throw new Error("this subscriber's stream died");
  });
  const second = bus.subscribe(taskId, () => {
    delivered++;
  });

  bus.emit(taskId, "run-1", { type: "log", level: "info", message: "still delivered" });
  first();
  second();

  assert.equal(delivered, 1);
});
