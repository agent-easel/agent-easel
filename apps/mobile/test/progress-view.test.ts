import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProgressJoin, ProgressSubflow, ProgressVisit } from "@agent-easel/domain-validation";
import {
  parallelLabel,
  progressRowView,
  subflowRowTitle,
  visitTag,
} from "../src/runs/progress-view.ts";
import { atMinute } from "./support/run-detail.ts";

const visit = (overrides: Partial<ProgressVisit> = {}): ProgressVisit => ({
  kind: "visit",
  key: "agent:act-1",
  blockId: "worker",
  name: "Implementer",
  state: "working",
  at: atMinute(2),
  visit: 1,
  attention: null,
  blockKind: "agent",
  exit: null,
  ...overrides,
});

const join = (overrides: Partial<ProgressJoin> = {}): ProgressJoin => ({
  kind: "join",
  key: "join:merge",
  blockId: "merge",
  name: "Merge approvals",
  state: "waiting",
  at: atMinute(20),
  visit: 1,
  attention: null,
  round: 1,
  arrived: 1,
  sources: 2,
  ...overrides,
});

const subflow = (overrides: Partial<ProgressSubflow> = {}): ProgressSubflow => ({
  kind: "subflow",
  key: "subflow:inv-2",
  blockId: "sub",
  name: "Review",
  state: "finished",
  at: atMinute(30),
  visit: 2,
  attention: null,
  invocation: { id: "inv-2", flowId: "flow-review" },
  exit: { id: "approved", name: "Approved" },
  ...overrides,
});

type DetailRow = Parameters<typeof progressRowView>[0];

const statesFor = (rows: readonly DetailRow[]) => rows.map((row) => progressRowView(row).state);

const progressFor = (rows: readonly ProgressJoin[]) =>
  rows.map((row) => progressRowView(row).progress);

const artefacts = (row: DetailRow) => {
  const view = progressRowView(row);
  return [view.title, view.state, view.exit, view.visits, view.progress, view.opens];
};

await test("a visit row names the Block, its exit and the time it started", () => {
  // Arrange
  const row = visit({ exit: { id: "needs", name: "needs design" } });

  // Act
  const view = progressRowView(row);

  // Assert
  assert.deepEqual(view, {
    key: "agent:act-1",
    title: "Implementer",
    state: "working",
    at: atMinute(2),
    exit: "needs design",
    visits: null,
    progress: null,
    opens: false,
    invocationId: null,
  });
});

await test("a second visit of the same Block is tagged with its number", () => {
  // Act
  const tags = [1, 2, 3, 11, 21].map((count) => visitTag(count));

  // Assert
  assert.deepEqual(tags, [null, "2nd visit", "3rd visit", "11th visit", "21st visit"]);
  assert.deepEqual(artefacts(visit({ visit: 2 })), [
    "Implementer",
    "working",
    null,
    "2nd visit",
    null,
    false,
  ]);
});

await test("pending attention outranks the state the timeline derived", () => {
  // Arrange
  const asked = visit({ attention: "needs-input" });
  const broken = subflow({ attention: "problem" });

  // Act
  const states = statesFor([asked, broken]);

  // Assert
  assert.deepEqual(states, ["needs-input", "problem"]);
  assert.equal(progressRowView(broken).title, "Review");
});

await test("a Join row shows how many sources have arrived", () => {
  // Arrange
  const rows = [join(), join({ arrived: 2 }), join({ round: 2 }), join({ arrived: null })];

  // Act
  const progress = progressFor(rows);

  // Assert
  assert.deepEqual(progress, [
    "1 of 2 arrived",
    "2 of 2 arrived",
    "1 of 2 arrived · round 2",
    "round cancelled",
  ]);
});

await test("a Subflow row opens and names the Ending it returned by", () => {
  // Arrange
  const row = subflow();

  // Act
  const view = progressRowView(row);

  // Assert
  assert.deepEqual(
    [view.opens, view.exit, view.visits, subflowRowTitle(row)],
    [true, "Approved", "2nd visit", "Review"],
  );
});

await test("a parallel group names its lanes", () => {
  // Act
  const labels = [1, 2].map((branches) => parallelLabel(branches));

  // Assert
  assert.deepEqual(labels, ["Parallel · 1 branch", "Parallel · 2 branches"]);
});
