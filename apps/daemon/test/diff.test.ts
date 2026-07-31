import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.SWF_HOME = mkdtempSync(join(tmpdir(), "swf-test-"));

const { parsePatch, buildHunkPatch } = await import("../src/diff.js");

const PATCH = `diff --git a/src/app.ts b/src/app.ts
index 1234567..89abcde 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -10,7 +10,8 @@ export function checkout() {
   const cart = getCart();
-  return legacyCheckout(cart);
+  if (flags.newCheckout) return newCheckout(cart);
+  return legacyCheckout(cart);
 }
diff --git a/src/removed.ts b/src/removed.ts
deleted file mode 100644
--- a/src/removed.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-const gone = true;
-export default gone;
diff --git a/assets/logo.png b/assets/logo.png
index aaa..bbb 100644
Binary files a/assets/logo.png and b/assets/logo.png differ
`;

test("parses multiple files, classifying adds, deletes, and binaries", () => {
  const files = parsePatch(PATCH);
  assert.equal(files.length, 3);

  const [app, removed, logo] = files;
  assert.equal(app?.path, "src/app.ts");
  assert.equal(app?.kind, "modified");
  assert.equal(app?.hunks.length, 1);

  assert.equal(removed?.kind, "deleted");
  assert.equal(logo?.binary, true);
});

test("assigns the line numbers inline comments anchor to", () => {
  const [app] = parsePatch(PATCH);
  const hunk = app?.hunks[0];
  assert.ok(hunk);

  // Context lines advance both sides; additions advance only the new side.
  assert.deepEqual(
    hunk.lines.map((line) => [line.kind, line.oldLine, line.newLine]),
    [
      ["context", 10, 10],
      ["del", 11, undefined],
      ["add", undefined, 11],
      ["add", undefined, 12],
      ["context", 12, 13],
    ],
  );
});

test("rebuilds a single-hunk patch with counts recomputed from its own lines", () => {
  const [app] = parsePatch(PATCH);
  assert.ok(app);
  const hunk = app.hunks[0];
  assert.ok(hunk);

  const patch = buildHunkPatch(
    { ...app, additions: 2, deletions: 1, staged: false, generated: false },
    hunk,
  );

  assert.match(patch, /^diff --git a\/src\/app\.ts b\/src\/app\.ts$/m);
  // Three lines on the old side (2 context + 1 deletion), four on the new.
  assert.match(patch, /^@@ -10,3 \+10,4 @@$/m);
  assert.match(patch, /^\+  if \(flags\.newCheckout\) return newCheckout\(cart\);$/m);
});

test("renames carry the new path and remember the old one", () => {
  const files = parsePatch(`diff --git a/old/name.ts b/new/name.ts
similarity index 96%
rename from old/name.ts
rename to new/name.ts
--- a/old/name.ts
+++ b/new/name.ts
@@ -1,1 +1,1 @@
-const a = 1;
+const a = 2;
`);
  assert.equal(files[0]?.kind, "renamed");
  assert.equal(files[0]?.path, "new/name.ts");
  assert.equal(files[0]?.oldPath, "old/name.ts");
});
