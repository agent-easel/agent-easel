import assert from "node:assert/strict";
import { test } from "node:test";
import { runRowAge, runRowContext, runRowStatus } from "../src/runs/run-row.ts";
import {
  daysAgo,
  minutesAgo,
  needsInputRow,
  NOW,
  problemRow,
  runRow,
  settledRow,
  workingRow,
} from "./support/run-navigation.ts";

await test("the row badge names the attention the Run asks for", () => {
  // Act
  const statuses = [
    problemRow(),
    needsInputRow(),
    workingRow(),
    runRow({ blocks: [{ state: "waiting", freshness: "fresh", workingMessage: null }] }),
  ].map(runRowStatus);

  // Assert
  assert.deepEqual(statuses, ["problem", "needs-input", "working", "waiting"]);
});

await test("a settled Run's badge says whether it left a result behind", () => {
  // Act
  const statuses = [settledRow("Merged."), settledRow(null)].map(runRowStatus);

  // Assert
  assert.deepEqual(statuses, ["finished", "stopped"]);
});

await test("the row context line reads what the Run is doing or what it left", () => {
  // Act
  const contexts = [
    workingRow(),
    needsInputRow(),
    settledRow("Merged.", {
      repositories: [
        {
          blockId: "worker",
          blockName: "Implementer",
          threadId: "thread",
          branch: "fix/clipboard",
          pullRequests: [
            {
              host: "github.com",
              repository: "example/atlas",
              number: 800,
              url: "https://github.com/example/atlas/pull/800",
              state: "merged",
            },
          ],
          updatedAt: NOW,
          freshness: "fresh",
        },
      ],
    }),
    settledRow("Merged."),
    runRow({ id: "quiet", blocks: [] }),
  ].map(runRowContext);

  // Assert
  assert.deepEqual(contexts, [
    "Opened PR #42; waiting for its CI checks.",
    "Designer asks",
    "PR #800 merged",
    "Delivered",
    null,
  ]);
});

await test("the row age tells how long ago the Run last moved", () => {
  // Act
  const ages = [
    minutesAgo(0),
    minutesAgo(4),
    minutesAgo(60 * 3),
    minutesAgo(60 * 20),
    daysAgo(3),
  ].map((at) => runRowAge(at, NOW));

  // Assert
  assert.deepEqual(ages, ["just now", "4 min ago", "3 h ago", "20 h ago", "3 d ago"]);
});

await test("a settled Run that last moved yesterday reads as yesterday", () => {
  // Act
  const age = runRowAge(daysAgo(1, NOW), NOW);

  // Assert
  assert.equal(age, "yesterday");
});
