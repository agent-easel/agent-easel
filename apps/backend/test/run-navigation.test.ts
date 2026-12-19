import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { assert, expect, it } from "@effect/vitest";
import { prepared, preparedService } from "./support/prepared-runner.ts";
import { unnumberedRun } from "./support/navigation.ts";
import { promptSent, responseForwarded } from "./support/continuation.ts";
import { assertOk } from "./support/domain-setup.ts";
import {
  denseStepSummary,
  handedOnThrough,
  ideaToMergeFlow,
  joinInsideSubflowFlow,
  launchRefusedFor,
  namedWorkerLaunched,
  nestedSubflowFlow,
  refusedBesideFlow,
  revisitedTimes,
  skippableEndingFlow,
} from "./support/step-strip.ts";
import { placingGraph, resave, reviewPanelGraph, savedFlow, toEnding } from "./support/subflow.ts";
import type { AgentEasel } from "../src/index.ts";
import {
  agentBlock,
  allTurnsEnd,
  blockWorkerLaunched,
  conditionFlow,
  connection,
  continuationLoopFlow,
  executionFailed,
  flowInput,
  humanReviewFlow,
  launchedWorkers,
  loopWaitFlow,
  parallelReviewsFlow,
  parallelWaitFlow,
  racingEndingsFlow,
  resultReleasedToWait,
  resultsReleasedToHumanReviews,
  resultsReleasedToWait,
  waitContinuedNow,
  endingFlow,
  endingReached,
  fanOutFlow,
  handoffFlow,
  historyStarted,
  imageDispatchHeld,
  observeFor,
  parallelJoinFlow,
  representativeStepFlow,
  REPRESENTATIVE_STEP_NAMES,
  repositoryFactsObserved,
  resultReleasedToHumanReview,
  resultReleasedToSecondWorker,
  resultReported,
  reviewedEndingFlow,
  settled,
  twoExitFlow,
  twoWorkersStarted,
  twoRunsOfOneFlow,
  workerAtWork,
  workerLaunched,
  workingReported,
  workingReportedIdle,
  worktreeBound,
  worktreeFanOutFlow,
  worktreeReviewFlow,
} from "./support/scenarios.ts";

const repository = {
  branch: "feature/search",
  pullRequests: [
    {
      host: "github.com",
      repository: "example/search",
      number: 42,
      url: "https://github.com/example/search/pull/42",
      state: "open" as const,
    },
  ],
};

/** The second of two Runs of one Flow, created a minute after the first. */
const secondStart = {
  requestId: "second",
  input: "Second title\nHidden body",
  title: "Second title",
  createdAt: "2026-11-07T08:01:00.000Z",
};

it("unchanged worker observations change neither navigation metadata nor the last activity time", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c);
  await repositoryFactsObserved(world, await workerLaunched(world, input), repository);
  const listed = await f.listRunNavigation();
  assert(listed.ok);
  const navigation = listed.value;

  // Act
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(await f.listRunNavigation()).toStrictEqual({ ok: true, value: navigation });
});

it("worker branches and linked pull requests remain available after restarting AgentEasel", async (c) => {
  // Arrange
  const { h, f, t3, world, input } = await prepared(c);
  const launched = await workerLaunched(world, input);
  const { runId, threadId } = await repositoryFactsObserved(world, launched, repository);
  const before = await f.listRunNavigation();
  assert(before.ok);
  const navigation = before.value;
  await f.close();

  // Act
  const restarted = await h.open({ t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restarted.close());

  // Assert
  const run = await restarted.getRun(runId);
  assert(run.ok);
  expect(run.value.repositories).toMatchObject([{ threadId, ...repository }]);
  const listed = await restarted.listRunNavigation();
  assert(listed.ok);
  expect(listed.value[0]?.repositories).toStrictEqual(run.value.repositories);
  expect(listed.value[0]?.lastActivityAt).toBe(navigation[0]?.lastActivityAt);
});

it("an unavailable observation preserves last known worker repositories and marks them stale", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  const launched = await workerLaunched(world, input);
  const { runId } = await repositoryFactsObserved(world, launched, repository);
  t3.connection.available = false;

  // Act
  assert((await f.reconcileRuns()).ok);

  // Assert
  const run = await f.getRun(runId);
  assert(run.ok);
  expect(run.value.repositories).toMatchObject([{ ...repository, freshness: "stale" }]);
});

it("a Start with an over-long title creates no Run", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);

  // Act
  const result = await f.startRun({ ...input, title: "x".repeat(501) });

  // Assert
  assert(!result.ok);
  expect(result.error.code).toBe("validation");
  expect(result.error.issues.map((issue) => issue.path)).toStrictEqual(["title"]);
  expect(await f.listRunNavigation()).toStrictEqual({ ok: true, value: [] });
});

it("a Start with a non-canonical creation time creates no Run", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);

  // Act
  const result = await f.startRun({ ...input, createdAt: "2026-11-07 08:00" });

  // Assert
  assert(!result.ok);
  expect(result.error.code).toBe("validation");
  expect(result.error.issues.map((issue) => issue.path)).toStrictEqual(["createdAt"]);
  expect(await f.listRunNavigation()).toStrictEqual({ ok: true, value: [] });
});

it("a Start claiming a generated title creates no Run", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);

  // Act
  const result = await f.startRun({ ...input, titleProvenance: "generated" });

  // Assert
  assert(!result.ok);
  expect(result.error.code).toBe("validation");
  expect(result.error.issues.map((issue) => issue.path)).toStrictEqual(["titleProvenance"]);
  expect(await f.listRunNavigation()).toStrictEqual({ ok: true, value: [] });
});

it("a Start request stored before title provenance existed is accepted as legacy and replays to the same Run", async (c) => {
  // Arrange
  const { f, input, t3 } = await prepared(c);
  const launch = t3.threads.nextLaunch();
  const { titleProvenance: _absent, ...stored } = input;
  const accepted = await f.startRun(stored);
  assert(accepted.ok);

  // Act
  const replayed = await f.startRun({ ...stored, titleProvenance: "legacy" });

  // Assert
  assert(replayed.ok);
  expect(replayed.value.id).toBe(accepted.value.id);
  expect(replayed.value.titleProvenance).toBe("legacy");
  expect((await launch).title).toBe("EASEL-1 Entry worker · Improve search");
});

it("a started draft keeps its chosen title, its title provenance and creation order after restart", async (c) => {
  // Arrange
  const { h, f, t3, input } = await prepared(c);
  const newer = await f.startRun({
    ...input,
    requestId: "newer-draft",
    title: "Newer draft",
    createdAt: "2026-11-07T09:00:00.000Z",
  });
  assert(newer.ok);
  const older = await f.startRun({
    ...input,
    title: "  Chosen draft title  ",
    titleProvenance: "manual",
    createdAt: "2026-11-07T08:00:00.000Z",
  });
  assert(older.ok);
  await f.close();
  const restarted = await h.open({ t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restarted.close());

  // Act
  const result = await restarted.listRunNavigation();

  // Assert
  assert(result.ok);
  expect(
    result.value.map(({ id, title, titleProvenance, createdAt }) => ({
      id,
      title,
      titleProvenance,
      createdAt,
    })),
  ).toStrictEqual([
    {
      id: newer.value.id,
      title: "Newer draft",
      titleProvenance: "automatic",
      createdAt: "2026-11-07T09:00:00.000Z",
    },
    {
      id: older.value.id,
      title: "Chosen draft title",
      titleProvenance: "manual",
      createdAt: "2026-11-07T08:00:00.000Z",
    },
  ]);
  expect(older.value.titleProvenance).toBe("manual");
  expect(older.value.startedAt).not.toBe("2026-11-07T08:00:00.000Z");
});

it("Runs created at the same time are ordered by their Start request keys", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);
  assert((await f.startRun({ ...input, requestId: "b-draft" })).ok);
  assert((await f.startRun({ ...input, requestId: "a-draft" })).ok);

  // Act
  const result = await f.listRunNavigation();

  // Assert
  assert(result.ok);
  expect(result.value.map((entry) => entry.creationKey)).toStrictEqual(["a-draft", "b-draft"]);
});

it("renaming a Run trims its title and makes it manual without changing its sibling or its Task", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c);
  const { first, second } = await twoRunsOfOneFlow(world, input, { ...input, ...secondStart });

  // Act
  const renamed = await f.renameRun(first.id, { title: "  Independent name  " });

  // Assert
  assert(renamed.ok);
  expect(renamed.value.title).toBe("Independent name");
  expect(renamed.value.titleProvenance).toBe("manual");
  expect(renamed.value.definitions).toStrictEqual(first.definitions);
  expect(renamed.value.events).toStrictEqual(first.events);
  expect(renamed.value.input).toBe(first.input);
  expect(renamed.value.task.title).toBe(first.task.title);
  const other = await f.getRun(second.id);
  assert(other.ok);
  expect(other.value.title).toBe("Second title");
  expect(other.value.titleProvenance).toBe("automatic");
  const navigation = await f.listRunNavigation();
  assert(navigation.ok);
  expect(navigation.value.find((entry) => entry.id === first.id)?.titleProvenance).toBe("manual");
});

it("an Archived Run cannot be renamed and keeps its title", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c);
  const { first } = await twoRunsOfOneFlow(world, input, { ...input, ...secondStart });
  assert((await f.archiveRun(first.id)).ok);

  // Act
  const result = await f.renameRun(first.id, { title: "Too late" });

  // Assert
  assert(!result.ok);
  expect(result.error).toMatchObject({
    code: "conflict",
    message: "An Archived Run cannot be renamed.",
  });
  const run = await f.getRun(first.id);
  assert(run.ok);
  expect(run.value.title).toBe(first.title);
});

it("a whitespace-only Run title is rejected", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c);
  const { first } = await twoRunsOfOneFlow(world, input, { ...input, ...secondStart });

  // Act
  const result = await f.renameRun(first.id, { title: " \t " });

  // Assert
  assert(!result.ok);
  expect(result.error.code).toBe("validation");
});

it("global navigation leaves out an archived Run and keeps the others in creation order", async (c) => {
  // Arrange
  const { f, input, world } = await prepared(c);
  const { first, second } = await twoRunsOfOneFlow(world, input, { ...input, ...secondStart });
  await f.renameRun(first.id, { title: "Latest activity on oldest Run" });
  const third = await f.startRun({
    ...input,
    requestId: "third",
    title: "Third title",
    input: "Third title",
    createdAt: "2026-11-07T08:02:00.000Z",
  });
  assert(third.ok);
  assert((await f.archiveRun(second.id)).ok);

  // Act
  const result = await f.listRunNavigation();

  // Assert
  assert(result.ok);
  expect(result.value.map((run) => run.id)).toStrictEqual([third.value.id, first.id]);
  expect(result.value.map((run) => run.lifecycle)).toStrictEqual(["active", "active"]);
});

it("snoozing an open Run leaves execution, attention and history unchanged", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);
  const started = await f.startRun(input);
  assert(started.ok);
  await f.reconcileRuns();
  const before = await f.getRun(started.value.id);

  // Act
  const result = await f.snoozeRun(started.value.id);

  // Assert
  expect(result).toStrictEqual({ ok: true, value: { snoozed: true, woke: false } });
  expect(await f.getRun(started.value.id)).toStrictEqual(before);
  const navigation = await f.listRunNavigation();
  assert(navigation.ok);
  expect(navigation.value[0]?.presentation).toStrictEqual({ snoozed: true, woke: false });
});

it("navigation identifies a started Run with the same number as Run detail", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);
  const started = await f.startRun(input);
  assert(started.ok);
  const detail = await f.getRun(started.value.id);
  assert(detail.ok);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(detail.value.number).toBeGreaterThan(0);
  expect(navigation.value[0]?.number).toBe(detail.value.number);
});

it("navigation and Run detail preserve an absent stored Run number", async (c) => {
  // Arrange
  const { f, runId } = await unnumberedRun(c);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.number).toBeNull();
  const detail = await f.getRun(runId);
  assert(detail.ok);
  expect(detail.value.number).toBeNull();
});

it("a pending native request in navigation carries the worker's pending request count and its Block name", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c);
  const worker = await workerLaunched(world, input);
  world.t3.threads.recordThreadFacts(worker.threadId, { pendingRequestCount: 2 });
  await observeFor("observe the native requests", world, worker.runId, (run) =>
    run.attention.some((matter) => matter.kind === "native-request" && !matter.settledAt),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.attention.matters).toMatchObject([
    { kind: "native-request", pendingRequestCount: 2, blockName: "Entry worker" },
  ]);
  const pending = await f.getRun(worker.runId);
  expect(pending).toMatchObject({ value: { statusSummary: { needsInput: true } } });

  world.t3.threads.recordThreadFacts(worker.threadId, { pendingRequestCount: 0 });
  const cleared = await observeFor("observe the answered request", world, worker.runId, (run) =>
    run.attention.some((matter) => matter.kind === "native-request" && matter.settledAt !== null),
  );
  expect(cleared.statusSummary).toMatchObject({ needsInput: false, problem: false });
});

it("a Run whose worktree creation failed is a Problem in navigation without an attention matter", async (c) => {
  // Arrange
  const { f, t3, input } = await prepared(c, worktreeFanOutFlow);
  t3.threads.rejectLaunch = true;
  const started = await f.startRun(input);
  assert(started.ok);
  await f.reconcileRuns();

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  const entry = navigation.value.find((run) => run.id === started.value.id);
  expect(entry?.lifecycle).toBe("active");
  expect(entry?.attention).toStrictEqual({ needsInput: false, problem: true, matters: [] });
  expect(await f.getRun(started.value.id)).toMatchObject({
    value: { statusSummary: { needsInput: false, problem: true } },
  });
});

it("an Agent idle with a working report marks its Run Needs input in navigation without an attention matter", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c);
  const worker = await workingReportedIdle(world, await workerAtWork(world, input));

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.attention).toStrictEqual({
    needsInput: true,
    problem: false,
    matters: [],
  });
  const detail = await f.getRun(worker.runId);
  assert(detail.ok);
  expect(detail.value.statusSummary).toMatchObject({
    needsInput: true,
    problem: false,
    reviewLink: detail.value.blocks[0]?.link,
  });
  expect(detail.value.statusSummary?.reviewLink).toBeTruthy();
});

it("an Agent with a working report and pending delegated work does not ask for input", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c);
  const worker = await workerAtWork(world, input);
  await workingReported(world, worker);
  allTurnsEnd(world, worker);
  t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "pending", "completed");
  await f.reconcileRuns();

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(navigation).toMatchObject({
    ok: true,
    value: [{ attention: { needsInput: false, problem: false, matters: [] } }],
  });
});

it.effect("an unreported visit first needs review after three hours without progress", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, {}, { connectionRetryMs: 24 * 60 * 60_000 });
    yield* Effect.promise(() => workerAtWork(f.world, f.input));
    yield* TestClock.adjust(179 * 60_000);
    const before = yield* f.factory.listRunNavigation();

    // Act
    yield* TestClock.adjust(60_000);

    // Assert
    expect(before).toMatchObject({ value: [{ attention: { needsInput: false } }] });
    expect(yield* f.factory.listRunNavigation()).toMatchObject({
      value: [{ attention: { needsInput: true, matters: [] } }],
    });
  }),
);

it("navigation carries the recorded ending of a Run that reached it with its output", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, endingFlow("optional"));
  const worker = await workerAtWork(world, input);
  await resultReported(world, worker, { message: "https://example.test/pull/42" });
  await endingReached(world, worker.runId);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(navigation).toMatchObject({
    ok: true,
    value: [{ result: { endingName: "Shipped", outputMissing: false }, flowHasEndings: true }],
  });
});

it("navigation flags Output missing when an ending that required output was reached without it", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, reviewedEndingFlow);
  const worker = await workerAtWork(world, input);
  await resultReported(world, worker, { message: "Ready to review." });
  const review = await resultReleasedToHumanReview(world, worker);
  assert((await f.answerHumanOccurrence(review.occurrence.id, { exitId: "approve" })).ok);
  await endingReached(world, worker.runId);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(navigation).toMatchObject({
    ok: true,
    value: [{ result: { endingName: "Delivered", outputMissing: true }, flowHasEndings: true }],
  });
});

it("navigation has no result before an ending is reached and says the Flow has endings", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, endingFlow("optional"));
  await workerAtWork(world, input);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(navigation).toMatchObject({ ok: true, value: [{ result: null, flowHasEndings: true }] });
});

it("navigation says a Flow without endings has none", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c);
  await workerAtWork(world, input);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(navigation).toMatchObject({ ok: true, value: [{ result: null, flowHasEndings: false }] });
});

it("navigation carries a worktree Run's bound branch", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, worktreeReviewFlow);
  const worker = await worktreeBound(world, input);
  const detail = await f.getRun(worker.runId);
  assert(detail.ok && detail.value.workspace.mode === "worktree");

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(detail.value.workspace.branch).toStrictEqual(expect.any(String));
  expect(navigation).toMatchObject({
    ok: true,
    value: [{ boundBranch: detail.value.workspace.branch }],
  });
});

it("navigation has no bound branch for a checkout Run", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c);
  await workerAtWork(world, input);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  expect(navigation).toMatchObject({ ok: true, value: [{ boundBranch: null }] });
});

it("a just-started Run's step strip has its first step working, the rest not reached and no ending without endings", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, conditionFlow);
  await workerAtWork(world, input);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [
      { blockId: "worker", name: "Entry worker", state: "working" },
      { blockId: "follow-up", name: "Follow-up", state: "notReached" },
    ],
    end: null,
  });
});

it("before its first worker launches a new Run's step strip has only its first step working", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, fanOutFlow);
  const { release } = await imageDispatchHeld(world, input);
  c.onTestFinished(release);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(
    navigation.value[0]?.steps.items.map(({ blockId, state }) => [blockId, state]),
  ).toStrictEqual([
    ["worker", "working"],
    ["second", "notReached"],
    ["follow-up", "notReached"],
  ]);
});

it("a Run settled before any worker launched leaves every step not reached", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, fanOutFlow);
  const { runId, release } = await imageDispatchHeld(world, input);
  c.onTestFinished(release);
  assert((await f.settleRun(runId, {})).ok);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.lifecycle).toBe("settled");
  expect(navigation.value[0]?.steps.items.map(({ state }) => state)).toStrictEqual([
    "notReached",
    "notReached",
    "notReached",
  ]);
});

it("the step strip follows the reachable connection order through a Join and leaves the Join and Condition out", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, parallelJoinFlow);
  await twoWorkersStarted(world, input);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items).toStrictEqual([
    { blockId: "worker", name: "Entry worker", state: "working" },
    { blockId: "second", name: "Second entry", state: "working" },
    { blockId: "review", name: "Review", state: "notReached" },
    { blockId: "follow-up", name: "Follow-up", state: "notReached" },
  ]);
});

it("a step whose result was handed on is finished and the step it went to is working", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, handoffFlow);
  const worker = await resultReported(world, await workerAtWork(world, input));
  await resultReleasedToSecondWorker(world, worker);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(
    navigation.value[0]?.steps.items.map(({ blockId, state }) => [blockId, state]),
  ).toStrictEqual([
    ["worker", "finished"],
    ["parallel-block", "working"],
  ]);
});

it("the ending dot is open while the Run works and reached once the Run result is recorded", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, endingFlow("optional"));
  const worker = await workerAtWork(world, input);
  const working = await f.listRunNavigation();
  await resultReported(world, worker, { message: "https://example.test/pull/42" });
  await endingReached(world, worker.runId);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(working.ok && navigation.ok);
  expect(working.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "worker", name: "Entry worker", state: "working" }],
    end: { state: "open" },
  });
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "worker", name: "Entry worker", state: "finished" }],
    end: { state: "reached" },
  });
});

it("a step the Run never used stays not reached after the Run settles", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, twoExitFlow);
  const worker = await resultReported(world, await workerAtWork(world, input));
  const next = await resultReleasedToSecondWorker(world, worker);
  await settled(world, await resultReported(world, next));

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.lifecycle).toBe("settled");
  expect(
    navigation.value[0]?.steps.items.map(({ blockId, state }) => [blockId, state]),
  ).toStrictEqual([
    ["worker", "finished"],
    ["parallel-block", "finished"],
    ["follow-up", "notReached"],
  ]);
});

it("listing twice and listing after a restart give the same step strips", async (c) => {
  // Arrange
  const { h, t3, world, input, f } = await prepared(c, handoffFlow);
  const worker = await resultReported(world, await workerAtWork(world, input));
  await resultReleasedToSecondWorker(world, worker);
  const listed = await f.listRunNavigation();
  assert(listed.ok);
  const navigation = listed.value;

  // Act
  const again = await f.listRunNavigation();
  await f.close();
  const restarted = await h.open({ t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restarted.close());
  const reopened = await restarted.listRunNavigation();

  // Assert
  expect(again).toStrictEqual({ ok: true, value: navigation });
  assert(reopened.ok);
  expect(reopened.value.map((row) => row.steps)).toStrictEqual(navigation.map((row) => row.steps));
});

type StartInput = Awaited<ReturnType<typeof prepared>>["input"];

const minutesAfter = (start: StartInput, minutes: number) =>
  new Date(Date.parse(start.createdAt) + minutes * 60_000).toISOString();

const stepNames = (
  rows: readonly { id: string; steps: { items: readonly { name: string }[] } }[],
) => rows.map((row) => ({ id: row.id, names: row.steps.items.map((step) => step.name) }));

async function startedOnRevision(f: AgentEasel, input: StartInput, index: number) {
  const flow = assertOk(await f.getFlow(input.flowId));
  const [first, ...rest] = flow.graph.blocks;
  assertOk(
    await resave(f, input.flowId, {
      ...flow.graph,
      blocks: [{ ...first!, name: `Revision ${index}` }, ...rest],
    }),
  );
  return assertOk(
    await f.startRun({
      ...input,
      requestId: `revision-${index}`,
      createdAt: minutesAfter(input, index + 1),
    }),
  );
}

async function archivedRevisionCycles(f: AgentEasel, input: StartInput, count: number) {
  const listings: unknown[] = [];
  for (let index = 0; index < count; index++) {
    const run = await startedOnRevision(f, input, index);
    listings.push(stepNames(assertOk(await f.listRunNavigation())));
    assertOk(await f.archiveRun(run.id));
  }
  return listings;
}

it("repeated start, list and archive cycles over new revisions keep every strip on its own frozen revision", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);
  const active = assertOk(await f.startRun(input));
  assertOk(await f.snoozeRun(active.id));
  const before = assertOk(await f.listRunNavigation());

  // Act
  const listings = await archivedRevisionCycles(f, input, 6);
  assertOk(await f.restoreRun(active.id));
  const after = assertOk(await f.listRunNavigation());

  // Assert
  const activeNames = { id: active.id, names: ["Entry worker"] };
  expect(stepNames(before)).toStrictEqual([activeNames]);
  expect(listings).toStrictEqual(
    Array.from({ length: 6 }, (_, index) => [
      { id: expect.any(String), names: [`Revision ${index}`] },
      activeNames,
    ]),
  );
  expect(stepNames(after)).toStrictEqual([activeNames]);
  expect(after.map((row) => row.presentation)).toStrictEqual([{ snoozed: false, woke: false }]);
});

it("Runs sharing a revision keep one strip, and a revision whose Runs were all archived lists the same strip when started again", async (c) => {
  // Arrange
  const { f, input } = await prepared(c);
  const first = await startedOnRevision(f, input, 0);
  const second = assertOk(
    await f.startRun({ ...input, requestId: "shared", createdAt: minutesAfter(input, 2) }),
  );
  const shared = assertOk(await f.listRunNavigation());
  assertOk(await f.archiveRun(first.id));
  const remaining = assertOk(await f.listRunNavigation());
  assertOk(await f.archiveRun(second.id));

  // Act
  const empty = assertOk(await f.listRunNavigation());
  const third = assertOk(
    await f.startRun({ ...input, requestId: "again", createdAt: minutesAfter(input, 3) }),
  );
  const again = assertOk(await f.listRunNavigation());

  // Assert
  expect(stepNames(shared)).toStrictEqual([
    { id: second.id, names: ["Revision 0"] },
    { id: first.id, names: ["Revision 0"] },
  ]);
  expect(remaining.map((row) => row.steps)).toStrictEqual([shared[0]!.steps]);
  expect(empty).toStrictEqual([]);
  expect(stepNames(again)).toStrictEqual([{ id: third.id, names: ["Revision 0"] }]);
});

const HISTORY_RUNS = 100;
const STEPS_BYTES_PER_ROW_BUDGET = 2_048;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

it("the step strips of a large history stay within the navigation payload budget", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, representativeStepFlow);
  await historyStarted(world, input, HISTORY_RUNS);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value).toHaveLength(HISTORY_RUNS);
  const steps = navigation.value.map((row) => row.steps);
  expect(steps[0]?.items.map((step) => step.name)).toStrictEqual([...REPRESENTATIVE_STEP_NAMES]);
  expect(Math.max(...steps.map(bytes))).toBeLessThanOrEqual(STEPS_BYTES_PER_ROW_BUDGET);
});

it("a dense state-matrix strip of the representative Flow stays within the navigation payload budget", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, representativeStepFlow);
  await historyStarted(world, input, 1);
  const listed = await f.listRunNavigation();
  assert(listed.ok);

  // Act
  const dense = denseStepSummary(listed.value[0]!.steps);

  // Assert
  expect(dense.items).toHaveLength(REPRESENTATIVE_STEP_NAMES.length + 1);
  expect(bytes(dense)).toBeLessThanOrEqual(STEPS_BYTES_PER_ROW_BUDGET);
});

it("a pending Human review is needs input and owns the Run's attention", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, humanReviewFlow);
  await resultReleasedToHumanReview(
    world,
    await resultReported(world, await workerAtWork(world, input)),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.attention.needsInput).toBe(true);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [
      { blockId: "worker", name: "Entry worker", state: "finished" },
      { blockId: "review", name: "Review", state: "needsInput" },
      { blockId: "parallel-block", name: "Parallel work", state: "notReached" },
    ],
    end: null,
    attentionOwner: { index: 1, state: "needsInput" },
  });
});

it("a failed worker's step is a Problem and owns the Run's attention", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, handoffFlow);
  await executionFailed(world, await workerAtWork(world, input));

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.attention.problem).toBe(true);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [
      { blockId: "worker", name: "Entry worker", state: "problem" },
      { blockId: "parallel-block", name: "Parallel work", state: "notReached" },
    ],
    end: null,
    attentionOwner: { index: 0, state: "problem" },
  });
});

it("a step with an older pending Human occurrence stays needs input after a newer one is answered", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, parallelReviewsFlow(2));
  const workers = await twoWorkersStarted(world, input);
  const run = await resultsReleasedToHumanReviews(world, workers, "Ready for review.");
  const newer = run.humanOccurrences.at(-1)!;
  assert((await f.answerHumanOccurrence(newer.id, { exitId: "approve" })).ok);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items.at(-1)).toStrictEqual({
    blockId: "review",
    name: "Review",
    state: "needsInput",
    visits: 2,
  });
  expect(navigation.value[0]?.steps.attentionOwner).toStrictEqual({
    index: 2,
    state: "needsInput",
  });
});

it("a Wait with an older pending arrival stays waiting after a newer one is continued", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, parallelWaitFlow);
  const workers = await twoWorkersStarted(world, input);
  await resultsReleasedToWait(world, workers, [{ message: "First." }, { message: "Second." }]);
  const run = assertOk(await f.getRun(workers[0].runId));
  assert((await f.continueWaitArrival(run.waitArrivals.at(-1)!.id)).ok);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items.at(-1)).toStrictEqual({
    blockId: "cool-down",
    name: "Cool down",
    state: "waiting",
    visits: 2,
  });
  expect(navigation.value[0]?.steps.attentionOwner).toBeUndefined();
});

it("a loop adds no steps: the revisited step works again with its visit count and the Wait it passed is finished", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, loopWaitFlow);
  const worker = await workerAtWork(world, input);
  world.t3.threads.busyAgainOnSend(worker.threadId);
  await resultReported(world, worker);
  await waitContinuedNow(world, await resultReleasedToWait(world, worker));
  await observeFor("observe the revisit", world, worker.runId, (run) =>
    run.blocks.some((block) => block.blockId === "worker" && block.state === "working"),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items).toStrictEqual([
    { blockId: "worker", name: "Entry worker", state: "working", visits: 2 },
    { blockId: "cool-down", name: "Cool down", state: "finished" },
  ]);
});

it("a Continuation's pass-through counts as reached and not as a visit", async (c) => {
  // Arrange
  const { world, input, f, t3 } = await prepared(c, continuationLoopFlow);
  const worker = await resultReported(world, await workerAtWork(world, input));
  await responseForwarded(world, worker, await promptSent(world, worker));
  const followUp = await blockWorkerLaunched(world, worker.runId, "follow-up");
  t3.threads.busyAgainOnSend(followUp.threadId);
  await resultReported(world, followUp, { message: "Reviewed the spec." });
  await observeFor("observe the pass-through", world, worker.runId, () =>
    [...t3.threads.sends.values()].some((send) => send.payload.threadId === followUp.threadId),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items).toStrictEqual([
    { blockId: "worker", name: "Entry worker", state: "finished" },
    { blockId: "spec", name: "Spec", state: "finished" },
    { blockId: "follow-up", name: "Follow-up", state: "working", visits: 2 },
  ]);
});

it("a top-level Join waiting at 1 of 2 is a mark in traversal position", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, parallelJoinFlow);
  const [first] = await twoWorkersStarted(world, input);
  await resultReported(world, first);
  await observeFor("observe the arrival", world, first.runId, (run) =>
    run.joins.some((join) => join.arrived === 1),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items).toStrictEqual([
    { blockId: "worker", name: "Entry worker", state: "finished" },
    { blockId: "second", name: "Second entry", state: "working" },
    { blockId: "merge", name: "Merge", state: "joinWaiting", arrived: 1, expected: 2 },
    { blockId: "review", name: "Review", state: "notReached" },
    { blockId: "follow-up", name: "Follow-up", state: "notReached" },
  ]);
});

it("an Idea to merge Run in Code Reviewer's third visit shows Spec to merge working with its inner path", async (c) => {
  // Arrange
  const { world, input, f, agent } = await prepared(c);
  const flow = await ideaToMergeFlow(f, agent.id);
  const runId = assertOk(await f.startRun({ ...input, flowId: flow.id })).id;
  const reviewer = await handedOnThrough(world, runId, [
    "Griller",
    "Spec",
    "Tickets",
    "Code Reviewer",
  ]);
  await revisitedTimes(world, reviewer, 2);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [
      { blockId: "griller", name: "Griller", state: "finished" },
      { blockId: "designer", name: "Designer", state: "notReached" },
      { blockId: "spec", name: "Spec", state: "finished" },
      { blockId: "tickets", name: "Tickets", state: "finished" },
      {
        blockId: "spec-to-merge",
        name: "Spec to merge",
        state: "working",
        inner: { path: ["Code Reviewer"], visits: 3 },
      },
    ],
    end: { state: "open" },
  });
});

it("a Subflow aggregates its invocations: a failed inner worker makes it a Problem that owns the attention, with its queued count", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const child = await savedFlow(f, { name: "Review", graph: reviewPanelGraph(agent.id) });
  const base = placingGraph(child.id);
  const parent = await savedFlow(f, {
    name: "Queue",
    graph: {
      ...base,
      flowInput: flowInput("first", "second"),
      blocks: [
        agentBlock("first", "First", agent.id),
        agentBlock("second", "Second", agent.id),
        ...base.blocks,
      ],
      connections: [
        connection("first", "done", "inner-0"),
        connection("second", "done", "inner-0"),
        toEnding("inner-0", "needs-changes", "done"),
      ],
    },
  });
  const runId = assertOk(await f.startRun({ ...input, flowId: parent.id })).id;
  const {
    workers: [first, second],
  } = await launchedWorkers(world, runId);
  await resultReported(world, first!, { message: "One" });
  const security = await namedWorkerLaunched(world, runId, "Security reviewer");
  await resultReported(world, second!, { message: "Two" });
  await observeFor("observe the queued invocation", world, runId, (run) =>
    Boolean(run.subflows?.some((placement) => placement.queued === 1)),
  );
  const queued = await f.listRunNavigation();
  await executionFailed(world, security);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(queued.ok && navigation.ok);
  expect(queued.value[0]?.steps.items.at(-1)).toStrictEqual({
    blockId: "inner-0",
    name: "Inner 0",
    state: "working",
    visits: 2,
    inner: { path: ["Security reviewer"] },
    queued: 1,
  });
  expect(navigation.value[0]?.steps.items.at(-1)).toStrictEqual({
    blockId: "inner-0",
    name: "Inner 0",
    state: "problem",
    visits: 2,
    inner: { path: ["Security reviewer"] },
    queued: 1,
  });
  expect(navigation.value[0]?.steps.attentionOwner).toStrictEqual({ index: 2, state: "problem" });
});

it("a Subflow step keeps its inner error as its state while a pending inner Human owns the Run's attention", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const flow = await refusedBesideFlow(f, agent.id, "review");
  launchRefusedFor(world, "Broken");
  const runId = assertOk(await f.startRun({ ...input, flowId: flow.id })).id;
  await resultReported(world, await namedWorkerLaunched(world, runId, "Draft"));
  await observeFor("observe the refused launch beside the pending review", world, runId, (run) =>
    run.attention.some((matter) => matter.kind === "human"),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.attention).toMatchObject({ needsInput: true, problem: false });
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "stage", name: "Stage", state: "problem", inner: { path: ["Review"] } }],
    end: { state: "open" },
    attentionOwner: { index: 0, state: "needsInput" },
  });
});

it("a Subflow step's failed inner worker names the Problem it owns, not an earlier inner error", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const flow = await refusedBesideFlow(f, agent.id, "later");
  launchRefusedFor(world, "Broken");
  const runId = assertOk(await f.startRun({ ...input, flowId: flow.id })).id;
  await resultReported(world, await namedWorkerLaunched(world, runId, "Draft"));
  await executionFailed(world, await namedWorkerLaunched(world, runId, "Later"));

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.attention.problem).toBe(true);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "stage", name: "Stage", state: "problem", inner: { path: ["Later"] } }],
    end: { state: "open" },
    attentionOwner: { index: 0, state: "problem" },
  });
});

it("a nested Subflow's inner path names each placement down to the working Block", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const flow = await nestedSubflowFlow(f, agent.id);
  const runId = assertOk(await f.startRun({ ...input, flowId: flow.id })).id;
  await namedWorkerLaunched(world, runId, "Work");

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items).toStrictEqual([
    {
      blockId: "outer",
      name: "Outer stage",
      state: "working",
      inner: { path: ["Review stage", "Work"] },
    },
  ]);
});

it("a Join waiting inside a Subflow shows as waiting on that Subflow", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const flow = await joinInsideSubflowFlow(f, agent.id);
  const runId = assertOk(await f.startRun({ ...input, flowId: flow.id })).id;
  const builder = await namedWorkerLaunched(world, runId, "Builder");
  const checker = await namedWorkerLaunched(world, runId, "Checker");
  await resultReported(world, builder);
  await resultReported(world, checker, { exit: "skip" });
  await observeFor("observe the inner Join waiting", world, runId, (run) =>
    run.blocks.every((block) => block.name !== "Checker" || block.state === "finished"),
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps.items).toStrictEqual([
    { blockId: "stage", name: "Stage", state: "waiting", inner: { path: ["Merge"] } },
  ]);
});

it("a Subflow whose invocation returned nothing is finished and the Run without a result has no result", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const child = await skippableEndingFlow(f, agent.id);
  const parent = await savedFlow(f, { name: "Optional stage", graph: placingGraph(child.id) });
  const runId = assertOk(await f.startRun({ ...input, flowId: parent.id })).id;
  const worker = await namedWorkerLaunched(world, runId, "Entry worker");
  await resultReported(world, worker, { exit: "skip" });
  await observeFor("observe the Run settle", world, runId, (run) => run.lifecycle === "settled");

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "inner-0", name: "Inner 0", state: "finished" }],
    end: { state: "noResult" },
  });
});

it("the ending is reached as soon as the Run result is recorded, while the workers are still stopping", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, racingEndingsFlow);
  const [first] = await twoWorkersStarted(world, input);
  await resultReported(world, first, { message: "https://example.test/pull/42" });
  await endingReached(world, first.runId);
  assert((await f.reconcileRuns()).ok);

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]).toMatchObject({ lifecycle: "active", settlement: "stopping" });
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [
      { blockId: "worker", name: "Entry worker", state: "working" },
      { blockId: "second", name: "Second entry", state: "working" },
    ],
    end: { state: "reached" },
  });
});

it("a Run settled manually without a result has its stopped step and a settled-manually ending", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, endingFlow("optional"));
  const worker = await workerAtWork(world, input);
  assert((await f.settleRun(worker.runId, { stopWorkers: true })).ok);
  allTurnsEnd(world, worker, "interrupted");
  await observeFor(
    "observe the settlement",
    world,
    worker.runId,
    (run) => run.lifecycle === "settled",
  );

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "worker", name: "Entry worker", state: "stopped" }],
    end: { state: "settledManually" },
  });
});

it("a Run settled automatically without reaching an ending has no result", async (c) => {
  // Arrange
  const { world, input, f, agent } = await prepared(c);
  const flow = await skippableEndingFlow(f, agent.id);
  const runId = assertOk(await f.startRun({ ...input, flowId: flow.id })).id;
  const worker = await namedWorkerLaunched(world, runId, "Entry worker");
  await settled(world, await resultReported(world, worker, { exit: "skip" }));

  // Act
  const navigation = await f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value[0]?.steps).toStrictEqual({
    items: [{ blockId: "worker", name: "Entry worker", state: "finished" }],
    end: { state: "noResult" },
  });
});
