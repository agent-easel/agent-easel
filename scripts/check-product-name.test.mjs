import assert from "node:assert/strict";
import test from "node:test";
import { findOldProductName } from "./check-product-name.mjs";

const files = {
  "docs/a.md": "Use T3 Factory today.\nAgentEasel only.",
  "docs/b.md": "See https://github.com/alimek/t3-factory/issues/1 and agenteasel.",
  "CHANGELOG.md": "t3factory.app was the old domain",
  ".github/release/bridge-mac.yml": "releaseName: T3 Factory 0.12.0",
  "docs/c.md": "Download from t3factory.app or T3.Factory-1.dmg.",
};

await test("flags the old product name outside the allowlist and repository URLs", () => {
  // Act
  const found = findOldProductName(Object.keys(files), (file) => files[file]);

  // Assert
  assert.deepEqual(
    found.map((line) => line.split(": ")[0]),
    ["docs/a.md:1", "docs/c.md:1"],
  );
});
