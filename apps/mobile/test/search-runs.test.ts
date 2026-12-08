import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { searchRuns } from "../src/runs/search-runs.ts";
import { needsInputRow, runRow, settledRow, workingRow } from "./support/run-navigation.ts";

const world = [
  workingRow({ id: "working", number: 171, title: "Diagnostic log export" }),
  needsInputRow(),
  settledRow("Merged.", { id: "settled", number: 170 }),
  runRow({ id: "old", number: 12, title: "Search result filters", flowName: "Bug fix" }),
];

test("an empty search lists every Run in the order it was given", () => {
  // Act
  const found = searchRuns(world, "   ");

  // Assert
  assert.deepEqual(
    found.map((row) => row.id),
    ["working", "needs-input", "settled", "old"],
  );
});

test("a search finds a Run by a word in its title or Flow", () => {
  // Act
  const byTitle = searchRuns(world, "clipboard");
  const byFlow = searchRuns(world, "design");

  // Assert
  assert.deepEqual(
    byTitle.map((row) => row.id),
    ["settled"],
  );
  assert.deepEqual(
    byFlow.map((row) => row.id),
    ["needs-input"],
  );
});

test("a search finds the older Run the Inbox no longer shows", () => {
  // Act
  const found = searchRuns(world, "filters");

  // Assert
  assert.deepEqual(
    found.map((row) => row.id),
    ["old"],
  );
});

test("a search by EASEL reference finds exactly that Run", () => {
  // Act
  const found = searchRuns(world, "EASEL-170");

  // Assert
  assert.deepEqual(
    found.map((row) => row.id),
    ["settled"],
  );
});

test("every search word has to match somewhere in the Run", () => {
  // Act
  const both = searchRuns(world, "bug FIX");
  const mixed = searchRuns(world, "bug diagnostic");

  // Assert
  assert.deepEqual(
    both.map((row) => row.id),
    ["settled", "old"],
  );
  assert.deepEqual(mixed, []);
});
