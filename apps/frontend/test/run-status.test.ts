import { expect, it } from "vite-plus/test";
import {
  isQuietRun,
  lifecycleAt,
  runActivity,
  runFreshness,
  pulsesWorking,
  rowIcon,
  runResultState,
  waitsForWorkerConfirmation,
} from "../src/run-status.ts";
import { block, event, runDetail, runEntry } from "./support/run.ts";

it("a reopened Run shows the time of its latest settlement", () => {
  // Arrange
  const run = {
    ...runDetail(),
    events: [
      { ...event(1), kind: "run-settled", observedAt: "2026-11-08T09:00:00Z" },
      { ...event(2), kind: "run-activated", observedAt: "2026-11-08T09:30:00Z" },
      { ...event(3), kind: "run-settled", observedAt: "2026-11-08T10:15:00Z" },
    ],
  };

  // Act
  const at = lifecycleAt(run, "run-settled");

  // Assert
  expect(at).toBe("2026-11-08T10:15:00Z");
});

it("a finished Block with a pending handoff is idle and not yet waiting for worker confirmation", () => {
  // Arrange
  const run = {
    ...runEntry(),
    pendingWork: true,
    blocks: [{ ...block("worker"), state: "finished" as const }],
  };

  // Act
  const waiting = waitsForWorkerConfirmation(run);
  const activity = runActivity(run);

  // Assert
  expect(waiting).toBe(false);
  expect(activity).toBe("idle");
});

it("a Block that is waiting is the Waiting activity", () => {
  // Arrange
  const run = {
    ...runEntry(),
    blocks: [{ ...block("worker"), state: "waiting" as const }],
  };

  // Act
  const activity = runActivity(run);

  // Assert
  expect(activity).toBe("waiting");
});

it("a stale started block makes an active Run Not live since its latest observation", () => {
  // Arrange
  const run = {
    ...runDetail(),
    blocks: [
      { ...block("worker"), freshness: "stale" as const, observedAt: "2026-11-08T09:40:00Z" },
      { ...block("review"), observedAt: "2026-11-08T09:44:00Z" },
      { ...block("untouched"), state: "not-started" as const, observedAt: "2026-11-08T09:50:00Z" },
    ],
  };

  // Act
  const freshness = runFreshness(run, false);

  // Assert
  expect(freshness).toStrictEqual({ live: false, lastObservedAt: "2026-11-08T09:44:00Z" });
});

it("unavailable live delivery makes an active Run Not live although its blocks were fresh", () => {
  // Arrange
  const run = {
    ...runDetail(),
    blocks: [{ ...block("worker"), observedAt: "2026-11-08T09:44:00Z" }],
  };

  // Act
  const freshness = runFreshness(run, true);

  // Assert
  expect(freshness).toStrictEqual({ live: false, lastObservedAt: "2026-11-08T09:44:00Z" });
});

it("a Settled Run with a stale block is not reported Not live", () => {
  // Arrange
  const run = {
    ...runDetail(),
    lifecycle: "settled" as const,
    blocks: [{ ...block("worker"), state: "finished" as const, freshness: "stale" as const }],
  };

  // Act
  const freshness = runFreshness(run, false);

  // Assert
  expect(freshness).toStrictEqual({ live: true });
});

function runWithEnding() {
  const run = runDetail();
  const graph = run.definitions.flow.graph;
  const ending = {
    id: "shipped",
    name: "Shipped",
    description: "",
    output: "required" as const,
    outputDescription: "URL of the PR",
  };
  return {
    ...run,
    definitions: {
      ...run.definitions,
      flow: {
        ...run.definitions.flow,
        graph: { ...graph, finish: { position: { x: 800, y: 0 }, endings: [ending] } },
      },
    },
  };
}

it("a Run whose captured Flow has no endings has no Result section", () => {
  // Arrange
  const run = { ...runDetail(), lifecycle: "settled" as const, gateOpen: false };

  // Act
  const state = runResultState(run);

  // Assert
  expect(state).toBe("none");
});

it("an open Run with endings and no result can still reach one", () => {
  // Arrange
  const run = runWithEnding();

  // Act
  const state = runResultState(run);

  // Assert
  expect(state).toBe("not-yet");
});

it("a Run whose gate closed without a result ended without one", () => {
  // Arrange
  const run = { ...runWithEnding(), gateOpen: false };

  // Act
  const state = runResultState(run);

  // Assert
  expect(state).toBe("not-reached");
});

it("the working marker pulses only while the Run's activity is working and its row is not quiet", () => {
  // Arrange
  const working = { ...runEntry(), blocks: [{ ...block("worker"), state: "working" as const }] };
  const stale = {
    ...working,
    blocks: [{ ...block("worker"), state: "working" as const, freshness: "stale" as const }],
  };
  const snoozed = { ...working, presentation: { snoozed: true, woke: false } };
  const settled = { ...working, lifecycle: "settled" as const };
  const waiting = { ...working, blocks: [{ ...block("worker"), state: "waiting" as const }] };

  // Act
  const pulses = [working, stale, snoozed, settled, waiting].map(pulsesWorking);

  // Assert
  expect(pulses).toStrictEqual([true, false, false, false, false]);
});

it("Snoozed and Settled Runs are quiet", () => {
  // Arrange
  const open = runEntry();

  // Act
  const quiet = [
    open,
    { ...open, presentation: { snoozed: true, woke: false } },
    { ...open, lifecycle: "settled" as const },
  ].map(isQuietRun);

  // Assert
  expect(quiet).toStrictEqual([false, true, true]);
});

type Steps = ReturnType<typeof runEntry>["steps"];

const rowRun = (state: ReturnType<typeof block>["state"], ...items: Steps["items"]) => ({
  ...runEntry(),
  blocks: [{ ...block("worker"), state }],
  steps: { items, end: null },
});

const stepIn = (state: "working" | "waiting" | "needsInput" | "problem" | "finished") => ({
  blockId: "worker",
  name: "Worker",
  state,
});

const joinStep = {
  blockId: "join",
  name: "Join",
  state: "joinWaiting" as const,
  arrived: 1,
  expected: 2,
};

it("an open Run has no row icon while its strip shows where the work or attention is", () => {
  // Arrange
  const runs = [
    rowRun("working", stepIn("working")),
    rowRun("waiting", stepIn("waiting")),
    rowRun("waiting", joinStep),
    rowRun("waiting", stepIn("needsInput")),
    rowRun("not-started", stepIn("problem")),
  ];

  // Act
  const icons = runs.map(rowIcon);

  // Assert
  expect(icons).toStrictEqual([null, null, null, null, null]);
});

it("an open Run keeps its row icon when its strip cannot show the activity", () => {
  // Arrange
  const runs = [
    rowRun("working", stepIn("finished")),
    rowRun("waiting"),
    { ...rowRun("finished", stepIn("finished")), pendingWork: true },
  ];

  // Act
  const icons = runs.map(rowIcon);

  // Assert
  expect(icons).toStrictEqual(["working", "waiting", "idle"]);
});

it("a Run idle by activity has no row icon while its first step shows as working", () => {
  // Arrange
  const run = rowRun("not-started", stepIn("working"));

  // Act
  const icon = rowIcon(run);

  // Assert
  expect(icon).toBeNull();
});

it("an attention badge replaces the row icon even without a strip marker", () => {
  // Arrange
  const idle = rowRun("not-started");
  const runs = [
    { ...idle, attention: { ...idle.attention, needsInput: true } },
    { ...idle, attention: { ...idle.attention, problem: true } },
  ];

  // Act
  const icons = runs.map(rowIcon);

  // Assert
  expect(icons).toStrictEqual([null, null]);
});

it("the strip's attention owner counts as a marker", () => {
  // Arrange
  const run = rowRun("not-started", stepIn("finished"));

  // Act
  const icon = rowIcon({
    ...run,
    steps: { ...run.steps, attentionOwner: { index: 0, state: "needsInput" } },
  });

  // Assert
  expect(icon).toBeNull();
});

it("Settled, finished and stale Runs keep their row icon beside markers and badges", () => {
  // Arrange
  const marked = rowRun("working", stepIn("working"));
  const attention = { ...marked.attention, needsInput: true };
  const stale = {
    ...marked,
    attention,
    blocks: [{ ...block("worker"), freshness: "stale" as const }],
  };
  const settled = { ...marked, attention, lifecycle: "settled" as const };
  const finished = rowRun("finished", stepIn("working"));

  // Act
  const icons = [settled, finished, stale].map(rowIcon);

  // Assert
  expect(icons).toStrictEqual(["settled", "finished", "stale"]);
});
