import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { rowsMountedAt } from "../src/components/growing-rows.ts";

const SCREEN = 800;

test("a list far from its end keeps the rows it has", () => {
  // Arrange
  const top = { offset: 0, viewport: SCREEN, content: 4 * SCREEN };

  // Act
  const mounted = rowsMountedAt(20, top);

  // Assert
  assert.equal(mounted, 20);
});

test("a list within two screens of its end mounts more rows before the end is seen", () => {
  // Arrange
  const nearEnd = { offset: 1.5 * SCREEN, viewport: SCREEN, content: 4 * SCREEN };

  // Act
  const mounted = rowsMountedAt(20, nearEnd);

  // Assert
  assert.ok(mounted > 20);
});
