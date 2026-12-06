import assert from "node:assert/strict";
import { test } from "node:test";
import { groupInboxRuns } from "../src/runs/inbox-groups.ts";
import {
  askedInT3Row,
  daysAgo,
  NOW,
  minutesAgo,
  needsInputRow,
  problemRow,
  runRow,
  settledRow,
  workingRow,
} from "./support/run-navigation.ts";

const seen =
  (viewed: Record<string, string> = {}) =>
  (runId: string) =>
    viewed[runId];

await test("a Run with Needs input or Problem lands in Needs you first", () => {
  // Arrange
  const rows = [settledRow("Merged."), workingRow(), problemRow(), needsInputRow()];

  // Act
  const inbox = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });

  // Assert
  assert.deepEqual(
    inbox.needsYou.map((row) => row.id),
    ["needs-input", "problem"],
  );
  assert.deepEqual(
    inbox.working.map((row) => row.id),
    ["working"],
  );
  assert.deepEqual(
    inbox.newResults.map((row) => row.id),
    ["settled"],
  );
});

await test("a worker that ended its turn with a question in T3 is still asked for", () => {
  // Arrange
  const rows = [askedInT3Row(), workingRow()];

  // Act
  const inbox = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });

  // Assert
  assert.deepEqual(
    inbox.needsYou.map((row) => row.id),
    ["asked-in-t3"],
  );
  assert.deepEqual(
    inbox.working.map((row) => row.id),
    ["working"],
  );
});

await test("a Snoozed Run is never asked for again", () => {
  // Arrange
  const rows = [needsInputRow({ presentation: { snoozed: true, woke: false } })];

  // Act
  const inbox = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });

  // Assert
  assert.deepEqual(inbox.needsYou, []);
  assert.deepEqual(
    inbox.working.map((row) => row.id),
    ["needs-input"],
  );
});

await test("a Run the phone opened after it settled is no longer a new result", () => {
  // Arrange
  const settled = settledRow("Merged.");
  const rows = [settled];

  // Act
  const unread = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });
  const read = groupInboxRuns(rows, {
    now: NOW,
    lastViewedAt: seen({ [settled.id]: settled.lastActivityAt }),
  });

  // Assert
  assert.deepEqual(
    unread.newResults.map((row) => row.id),
    ["settled"],
  );
  assert.deepEqual(read.newResults, []);
});

await test("a result the phone has not seen for longer than the recent window is no longer new", () => {
  // Arrange
  const rows = [settledRow("Merged.", { lastActivityAt: daysAgo(8) }), settledRow("Shipped.")];

  // Act
  const inbox = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });

  // Assert
  assert.deepEqual(
    inbox.newResults.map((row) => row.id),
    ["settled"],
  );
});

await test("a settled Run that recorded no result is not a new result", () => {
  // Arrange
  const rows = [settledRow(null), runRow({ id: "waiting", blocks: [] })];

  // Act
  const inbox = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });

  // Assert
  assert.deepEqual(inbox.newResults, []);
  assert.deepEqual(
    inbox.working.map((row) => row.id),
    ["waiting"],
  );
});

await test("each group reads newest activity first", () => {
  // Arrange
  const rows = [
    settledRow("First.", { id: "older", lastActivityAt: minutesAgo(300) }),
    settledRow("Second.", { id: "newer", lastActivityAt: minutesAgo(30) }),
    workingRow({ id: "quiet", lastActivityAt: minutesAgo(500) }),
    workingRow({ id: "busy", lastActivityAt: minutesAgo(5) }),
  ];

  // Act
  const inbox = groupInboxRuns(rows, { now: NOW, lastViewedAt: seen() });

  // Assert
  assert.deepEqual(
    inbox.newResults.map((row) => row.id),
    ["newer", "older"],
  );
  assert.deepEqual(
    inbox.working.map((row) => row.id),
    ["busy", "quiet"],
  );
});
