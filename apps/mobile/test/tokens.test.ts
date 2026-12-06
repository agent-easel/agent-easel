import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Color, RUN_STATES, Radius, Spacing, runState } from "../src/theme/tokens.ts";

const desktopCss = readFileSync(new URL("../../frontend/src/styles.css", import.meta.url), "utf8");
const darkBlock = /:root \{([\s\S]*?)\n\}/.exec(desktopCss)?.[1] ?? "";

function desktopToken(name: string) {
  const value = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i").exec(darkBlock)?.[1];
  assert.ok(value, `desktop dark token --${name}`);
  return Number.parseInt(`${value.slice(1)}ff`, 16);
}

await test("dark colours match the desktop tokens", () => {
  // Act
  const phone = [
    Color.background,
    Color.foreground,
    Color.card,
    Color.accent,
    Color.border,
    Color.mutedForeground,
    Color.subtleForeground,
    Color.primary,
    Color.primaryForeground,
  ];

  // Assert
  assert.deepEqual(
    phone,
    [
      "background",
      "foreground",
      "card",
      "accent",
      "border",
      "muted-foreground",
      "subtle-foreground",
      "primary",
      "primary-foreground",
    ].map(desktopToken),
  );
});

await test("Run states use the desktop names in the desktop order", () => {
  // Act
  const labels = RUN_STATES.map((kind) => runState(kind).label);

  // Assert
  assert.deepEqual(labels, ["Working", "Waiting", "Needs input", "Problem", "Finished", "Stopped"]);
});

await test("each Run state takes the desktop status colour", () => {
  // Act
  const colors = RUN_STATES.map((kind) => runState(kind).color);

  // Assert
  assert.deepEqual(
    colors,
    [
      "status-working",
      "status-waiting",
      "attention",
      "destructive",
      "success",
      "muted-foreground",
    ].map(desktopToken),
  );
});

await test("a Run state badge tints its colour at 16% like the desktop", () => {
  // Act
  const tints = [runState("working").tint, runState("stopped").tint];

  // Assert
  assert.deepEqual(tints, [0x22d3ee29, 0xa1a1aa29]);
});

await test("spacing follows the Figma 4-point scale and radius the Figma corner tokens", () => {
  // Act
  const spacing = [Spacing[1], Spacing[2], Spacing[3], Spacing[4], Spacing[6]];
  const radius = [Radius.sm, Radius.md, Radius.lg, Radius.xl];

  // Assert
  assert.deepEqual(spacing, [4, 8, 12, 16, 24]);
  assert.deepEqual(radius, [4, 7, 8, 12]);
});
