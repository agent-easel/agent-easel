import assert from "node:assert/strict";
import test from "node:test";
import { checkMarkdownLinks, checkPackageInvariants } from "./check-repo-invariants.mjs";

await test("accepts valid relative Markdown links and heading anchors", () => {
  // Arrange
  const files = new Map([
    [
      "docs/a.md",
      "# Alpha\n\n## My Section\n\nSee [B](b.md#target-heading) and [local](#my-section).\n",
    ],
    ["docs/b.md", "# Beta\n\n## Target heading\n"],
  ]);

  // Act
  const issues = checkMarkdownLinks(files);

  // Assert
  assert.deepEqual(issues, []);
});

await test("reports broken relative file links and missing heading anchors", () => {
  // Arrange
  const files = new Map([
    ["docs/a.md", "# Alpha\n\nSee [missing](gone.md) and [bad anchor](b.md#nope).\n"],
    ["docs/b.md", "# Beta\n\n## Real heading\n"],
  ]);

  // Act
  const issues = checkMarkdownLinks(files);

  // Assert
  assert.equal(issues.length, 2);
  assert.match(issues[0], /broken file link/);
  assert.match(issues[1], /broken anchor/);
});

await test("flags desktop version drift and non-exact dependency ranges", () => {
  // Arrange
  const packages = new Map([
    ["package.json", { version: "1.0.1", dependencies: { effect: "4.1.2" } }],
    ["apps/desktop/package.json", { version: "1.0.0", devDependencies: { electron: "^35.0.0" } }],
  ]);

  // Act
  const issues = checkPackageInvariants(packages, "1.0.1");

  // Assert
  assert.equal(issues.length, 2);
  assert.match(issues[0], /version mismatch/);
  assert.match(issues[1], /exact pin/);
});
