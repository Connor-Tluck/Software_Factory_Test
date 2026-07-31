import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SWF_HOME = mkdtempSync(join(tmpdir(), "swf-test-"));

const { webUrlFromRemote } = await import("../src/git.js");

test("converts the scp-like ssh form browsers cannot open", () => {
  assert.equal(webUrlFromRemote("git@github.com:Connor-Tluck/SFW_Testing.git"), "https://github.com/Connor-Tluck/SFW_Testing");
  assert.equal(webUrlFromRemote("git@gitlab.com:group/sub/project.git"), "https://gitlab.com/group/sub/project");
});

test("passes https remotes through without the .git suffix", () => {
  assert.equal(webUrlFromRemote("https://github.com/owner/repo.git"), "https://github.com/owner/repo");
  assert.equal(webUrlFromRemote("https://github.com/owner/repo"), "https://github.com/owner/repo");
  assert.equal(webUrlFromRemote("  https://github.com/owner/repo/  "), "https://github.com/owner/repo");
});

test("strips credentials so a tokenised remote never reaches the browser", () => {
  assert.equal(webUrlFromRemote("https://user:token@github.com/owner/repo.git"), "https://github.com/owner/repo");
});

test("drops the ssh port, which means nothing over https", () => {
  assert.equal(webUrlFromRemote("ssh://git@github.example.com:2222/owner/repo.git"), "https://github.example.com/owner/repo");
  assert.equal(webUrlFromRemote("git://github.com/owner/repo.git"), "https://github.com/owner/repo");
});

test("returns undefined for remotes with nowhere to link", () => {
  assert.equal(webUrlFromRemote("/Users/me/code/local-only"), undefined);
  assert.equal(webUrlFromRemote("../sibling-repo"), undefined);
  assert.equal(webUrlFromRemote("file:///Users/me/code/local-only"), undefined);
  assert.equal(webUrlFromRemote(""), undefined);
  assert.equal(webUrlFromRemote("   "), undefined);
});
