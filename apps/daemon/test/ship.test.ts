import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { readPrTemplate } from "../src/github.js";
import { prepareBranch } from "../src/routes/ship.js";

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe("readPrTemplate", () => {
  let root: string;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "swf-template-"));
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it("returns nothing when the repo has no template", () => {
    assert.equal(readPrTemplate(root), undefined);
  });

  it("ignores an empty template file", () => {
    mkdirSync(join(root, ".github"), { recursive: true });
    writeFileSync(join(root, ".github", "PULL_REQUEST_TEMPLATE.md"), "\n  \n");
    assert.equal(readPrTemplate(root), undefined);
  });

  it("prefers .github over the repo root, matching GitHub's own resolution", () => {
    writeFileSync(join(root, "PULL_REQUEST_TEMPLATE.md"), "root template");
    writeFileSync(join(root, ".github", "PULL_REQUEST_TEMPLATE.md"), "## Checklist\n- [ ] Flag wired\n");
    const found = readPrTemplate(root);
    assert.equal(found?.path, ".github/PULL_REQUEST_TEMPLATE.md");
    assert.equal(found?.body, "## Checklist\n- [ ] Flag wired");
  });
});

describe("prepareBranch", () => {
  let dir: string;
  let remote: string;
  let workspace: string;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "swf-ship-"));
    remote = join(dir, "origin.git");
    workspace = join(dir, "work");

    execFileSync("git", ["init", "--bare", "--initial-branch=main", remote]);
    execFileSync("git", ["clone", remote, workspace]);
    git(workspace, "config", "user.email", "test@example.com");
    git(workspace, "config", "user.name", "Test");
    writeFileSync(join(workspace, "README.md"), "seed\n");
    git(workspace, "add", "-A");
    git(workspace, "commit", "-m", "seed");
    git(workspace, "push", "-u", "origin", "main");
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("moves work off the default branch instead of pushing to it", async () => {
    writeFileSync(join(workspace, "feature.txt"), "work\n");

    const result = await prepareBranch(workspace, {
      taskId: "abcdef1234567890",
      branch: "main",
      base: "main",
      message: "Add a feature",
    });

    assert.equal(result.branch, "swf/abcdef12");
    assert.equal(result.committed, true);
    assert.equal(git(workspace, "rev-parse", "--abbrev-ref", "HEAD"), "swf/abcdef12");

    // main on the remote must be untouched, and the new branch must be there.
    const branches = git(remote, "branch", "--format=%(refname:short)").split("\n");
    assert.deepEqual(branches.sort(), ["main", "swf/abcdef12"]);
    assert.equal(
      git(remote, "rev-parse", "main"),
      git(workspace, "rev-parse", "swf/abcdef12~1"),
      "the base branch should not have moved",
    );
    assert.equal(git(workspace, "status", "--porcelain"), "");
  });

  it("pushes an existing task branch as-is, and reports when there was nothing to commit", async () => {
    git(workspace, "checkout", "-b", "swf/existing");
    writeFileSync(join(workspace, "second.txt"), "more\n");
    git(workspace, "add", "-A");
    git(workspace, "commit", "-m", "already committed");

    const result = await prepareBranch(workspace, {
      taskId: "zzzzzzzz",
      branch: "swf/existing",
      base: "main",
      message: "unused",
    });

    assert.equal(result.branch, "swf/existing");
    assert.equal(result.committed, false);
    assert.equal(git(remote, "rev-parse", "swf/existing"), git(workspace, "rev-parse", "HEAD"));
  });
});
