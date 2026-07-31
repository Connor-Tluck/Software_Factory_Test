import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_FLAGS, normalizeFlags } from "../src/control-plane.js";

/**
 * These values arrive from a LaunchDarkly project someone can edit by hand, so
 * the UI has to survive a flag being served the wrong type or an out-of-range
 * number without breaking or, worse, silently locking someone out of the app.
 */
describe("normalizeFlags", () => {
  it("falls back to defaults when nothing is served", () => {
    assert.deepEqual(normalizeFlags({}), DEFAULT_FLAGS);
  });

  it("takes valid values as-is", () => {
    assert.deepEqual(
      normalizeFlags({
        harnessDefault: "autofactory",
        runModesEnabled: { local: false, worktree: true, cloud: false },
        commandCenterMaxCells: 4,
      }),
      {
        harnessDefault: "autofactory",
        runModesEnabled: { local: false, worktree: true, cloud: false },
        commandCenterMaxCells: 4,
      },
    );
  });

  it("rejects an unknown harness rather than passing it to the daemon", () => {
    assert.equal(normalizeFlags({ harnessDefault: "gpt" }).harnessDefault, "claude");
  });

  it("keeps defaults for modes the flag does not mention or types wrongly", () => {
    assert.deepEqual(normalizeFlags({ runModesEnabled: { cloud: false, worktree: "yes" } }).runModesEnabled, {
      local: true,
      worktree: true,
      cloud: false,
    });
  });

  it("clamps the cell ceiling to a grid that can actually be laid out", () => {
    assert.equal(normalizeFlags({ commandCenterMaxCells: 100 }).commandCenterMaxCells, 9);
    assert.equal(normalizeFlags({ commandCenterMaxCells: 0 }).commandCenterMaxCells, 1);
    assert.equal(normalizeFlags({ commandCenterMaxCells: -3 }).commandCenterMaxCells, 1);
    assert.equal(normalizeFlags({ commandCenterMaxCells: 2.6 }).commandCenterMaxCells, 3);
  });

  it("ignores a non-numeric cell ceiling", () => {
    assert.equal(normalizeFlags({ commandCenterMaxCells: "lots" }).commandCenterMaxCells, 9);
  });
});
