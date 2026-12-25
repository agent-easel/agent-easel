import { StatementSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { assert, expect, it, vi } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type {
  ConnectionLiveMessage,
  NavigationLiveMessage,
  RunLiveMessage,
} from "@agent-easel/contracts";
import { ControlledT3 } from "./support/controlled-t3.ts";
import { factoryHarness } from "./support/factory.ts";
import { prepared, preparedService } from "./support/prepared-runner.ts";
import {
  appliedRun,
  liveReads,
  raceReads,
  failSecondRead,
  subscribe,
  watchNavigation,
  watchRun,
  withoutGeneration,
} from "./support/live.ts";
import {
  allTurnsEnd,
  handoffFlow,
  report,
  turnBegins,
  workerAtWork,
  workerFinal,
  workerWorking,
  workingReport,
  workingReportedIdle,
} from "./support/scenarios.ts";

import { makeLiveChanges } from "../src/live-changes.ts";
import { makeLiveStreams } from "../src/live-streams.ts";

const WORKING = "Opened PR #42; waiting for its CI checks.";

const showsWorking = (messages: readonly RunLiveMessage[]) =>
  appliedRun(messages)?.blocks[0]?.workingMessage === WORKING;

const firstRunNeedsInput = (message: NavigationLiveMessage | undefined) =>
  (message?._tag === "changed" ? message.upserts : message?.rows)?.[0]?.attention.needsInput;

it("a sweep that finds an idle worker as it was costs open navigation no read", async (c) => {
  // Arrange
  const { f, world, input } = await prepared(c, handoffFlow);
  await workingReportedIdle(world, await workerAtWork(world, input));
  assert((await f.reconcileRuns()).ok);
  const statements = vi.spyOn(StatementSync.prototype, "all");
  c.onTestFinished(() => statements.mockRestore());
  const navigationReads = () =>
    statements.mock.contexts.filter((statement) =>
      (statement as StatementSync).sourceSQL.includes("AS last_activity_at"),
    ).length;
  assert((await f.reconcileRuns()).ok);
  const navigation = subscribe(c, watchNavigation(f.live));
  await navigation.until((messages) => messages.length > 0);
  const opened = navigationReads();

  // Act
  assert((await f.reconcileRuns()).ok);
  await wait(100);

  // Assert
  expect(opened).toBeGreaterThan(0);
  expect(navigationReads()).toBe(opened);
});

it("an accepted Block report reaches open Run and navigation subscribers without another read", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const run = subscribe(c, watchRun(f.f.live, f.runId));
  const navigation = subscribe(c, watchNavigation(f.f.live));
  await run.until((messages) => messages.length > 0);
  await navigation.until((messages) => messages.length > 0);

  // Act
  const reply = await f.f.runtime.submit(workerWorking(f.blockId));

  // Assert
  expect(reply.code).toBe("ACCEPTED");
  const delivered = await run.until(showsWorking);
  expect(delivered.filter((message) => message._tag === "snapshot")).toHaveLength(1);
  const rows = await navigation.until((messages) =>
    messages.some(
      (message: NavigationLiveMessage) =>
        message._tag === "changed" &&
        message.upserts.some((row) => row.blocks[0]?.workingMessage === WORKING),
    ),
  );
  expect(rows.filter((message) => message._tag === "snapshot")).toHaveLength(1);
});

it("a later turn preserves both executions of the same worker binding", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };
  const run = subscribe(c, watchRun(f.f.live, f.runId));
  await run.until((messages) => messages.length > 0);
  turnBegins(f.world, worker, "reply-execution");

  // Act
  const reconciled = await f.f.reconcileRuns();

  // Assert
  assert(reconciled.ok);
  const current = await f.f.getRun(f.runId);
  assert(current.ok);
  const delivered = await run.until((messages) => messages.length > 1);
  const executions = appliedRun(delivered)?.executions;
  expect(executions).toStrictEqual(current.value.executions);
  expect(executions?.map((execution) => execution.executionId)).toStrictEqual([
    "execution-1",
    "reply-execution",
  ]);
  expect(executions?.[0]?.bindingId).toBe(executions?.[1]?.bindingId);
});

it("a report on another Run sends nothing to an open Run's subscriber", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const other = await f.f.startRun({ ...f.input, requestId: "start-two", title: "Other work" });
  assert(other.ok);
  assert((await f.f.reconcileRuns()).ok);
  const unrelated = subscribe(c, watchRun(f.f.live, other.value.id));
  const related = subscribe(c, watchRun(f.f.live, f.runId));
  await unrelated.until((messages) => messages.length > 0);

  // Act
  const reply = await f.f.runtime.submit(workerWorking(f.blockId));

  // Assert
  expect(reply.code).toBe("ACCEPTED");
  await related.until(showsWorking);
  expect(unrelated.messages.map((message) => message._tag)).toStrictEqual(["snapshot"]);
});

it("an unchanged worker observation sends only its observation times", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const run = subscribe(c, watchRun(f.f.live, f.runId));
  await run.until((messages) => messages.length > 0);

  // Act
  const reconciled = await f.f.reconcileRuns();

  // Assert
  assert(reconciled.ok);
  const current = await f.f.getRun(f.runId);
  assert(current.ok);
  const delivered = await run.until((messages) =>
    isDeepStrictEqual(withoutGeneration(appliedRun(messages)), withoutGeneration(current.value)),
  );
  expect(delivered.map((message) => message._tag)).toStrictEqual(["snapshot", "observed"]);
});

it("the first Run snapshot includes a report committed during its read", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };

  const changes = makeLiveChanges();
  // Built once: the first execution of this read commits a report while it runs.
  const racedRead = raceReads(
    Effect.promise(() => f.f.getRun(f.runId)),
    async () => {
      expect(await report(f.world, worker, workingReport())).toBe("ACCEPTED");
      changes.runChanged(f.runId);
    },
  );
  const live = makeLiveStreams(
    changes,
    {
      ...liveReads(f.f),
      getRun: () => racedRead,
    },
    (read) => read,
  );

  // Act
  const run = subscribe(c, watchRun(live, f.runId));

  // Assert
  const delivered = await run.until(showsWorking);
  expect(delivered[0]).toMatchObject({
    _tag: "snapshot",
    run: { blocks: expect.arrayContaining([expect.objectContaining({ workingMessage: WORKING })]) },
  });
  expect(run.envelopes[0]?.current).toBe(true);
  const current = await f.f.getRun(f.runId);
  assert(current.ok);
  expect(withoutGeneration(appliedRun(delivered))).toStrictEqual(withoutGeneration(current.value));
});

it("a snapshot raced on every read is not current until its catch-up is delivered", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const changes = makeLiveChanges();
  const getRun = raceReads(
    Effect.promise(() => f.f.getRun(f.runId)),
    async (index) => {
      assert((await f.f.renameRun(f.runId, { title: `Raced ${index}` })).ok);
      changes.runChanged(f.runId);
    },
    { through: 3 },
  );
  const live = makeLiveStreams(
    changes,
    { ...liveReads(f.f), getRun: () => getRun },
    (read) => read,
  );

  // Act
  const run = subscribe(c, watchRun(live, f.runId));

  // Assert
  await run.until(() => run.envelopes.some((envelope) => envelope.current));
  expect(run.envelopes[0]?.current).toBe(false);
  expect(appliedRun(run.messages)?.title).toBe("Raced 3");
});

it("a Run that does not exist is reported missing while the rest of its view stays live", async (c) => {
  // Arrange
  const factory = await (await factoryHarness(c)).open({ t3: new ControlledT3() });

  // Act
  const view = subscribe(
    c,
    factory.live.watchRunView({ navigation: true, runIds: ["missing-run"] }),
  );

  // Assert
  const [snapshot] = await view.until((messages) => messages.length > 1);
  expect(view.messages).toMatchObject([
    { _tag: "navigation", message: { _tag: "snapshot", rows: [] } },
    { _tag: "missing", runId: "missing-run", error: { code: "not_found" } },
  ]);
  expect(snapshot).toBeDefined();
  expect(view.envelopes[0]?.current).toBe(true);
});

it("one commit's Run and navigation changes arrive in the same envelope", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const view = subscribe(c, f.f.live.watchRunView({ navigation: true, runIds: [f.runId] }));
  await view.until((messages) => messages.length > 0);

  // Act
  expect((await f.f.runtime.submit(workerWorking(f.blockId))).code).toBe("ACCEPTED");

  // Assert
  const reported = (envelope: (typeof view.envelopes)[number]) =>
    envelope.messages.some(
      (message) => message._tag === "run" && message.message._tag === "changed",
    );
  await view.until(() => view.envelopes.some(reported));
  const together = view.envelopes.find(reported);
  expect(together?.messages.map((message) => message._tag).sort()).toStrictEqual([
    "navigation",
    "run",
  ]);
});

it("a re-read raced by another commit is not current until its catch-up arrives", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const changes = makeLiveChanges();
  const getRun = raceReads(
    Effect.promise(() => f.f.getRun(f.runId)),
    async () => {
      assert((await f.f.renameRun(f.runId, { title: "Raced later" })).ok);
      changes.runChanged(f.runId);
    },
    { from: 2 },
  );
  const live = makeLiveStreams(
    changes,
    { ...liveReads(f.f), getRun: () => getRun },
    (read) => read,
  );
  const run = subscribe(c, watchRun(live, f.runId));
  await run.until((messages) => messages.length > 0);

  // Act
  expect((await f.f.runtime.submit(workerWorking(f.blockId))).code).toBe("ACCEPTED");
  changes.runChanged(f.runId);

  // Assert
  await run.until((messages) => appliedRun(messages)?.title === "Raced later");
  expect(run.envelopes.map((envelope) => envelope.current)).toStrictEqual([true, false, true]);
});

it("a failed re-read marks the view not current until a later read succeeds", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const changes = makeLiveChanges();
  const reads = liveReads(f.f);
  const live = makeLiveStreams(
    changes,
    { ...reads, getRun: failSecondRead(() => reads.getRun(f.runId)) },
    (read) => read,
  );
  const run = subscribe(c, watchRun(live, f.runId));
  await run.until((messages) => messages.length > 0);

  // Act
  expect((await f.f.runtime.submit(workerWorking(f.blockId))).code).toBe("ACCEPTED");
  changes.runChanged(f.runId);

  // Assert
  await run.until(showsWorking);
  expect(run.envelopes.map((envelope) => envelope.current)).toStrictEqual([true, false, true]);
});

it("a T3 Code connection change reaches connection subscribers without another read", async (c) => {
  // Arrange
  const t3 = new ControlledT3();
  t3.connection.authorized = true;
  const factory = await (await factoryHarness(c)).open({ t3, connectionRetryMs: 60_000 });
  assert((await factory.configureConnection({ endpoint: "http://localhost:3773/mcp" })).ok);
  const connection = subscribe(c, factory.live.watchConnection());
  await connection.until((messages) => messages.length > 0);
  t3.connection.available = false;

  // Act
  const rechecked = await factory.recheckConnection();

  // Assert
  assert(rechecked.ok);
  const delivered = await connection.until((messages) => messages.length > 1);
  expect(delivered[1]).toStrictEqual({
    _tag: "changed",
    connection: rechecked.value,
  } satisfies ConnectionLiveMessage);
});

it.effect("live subscribers neither multiply Runner observations nor own handoff progress", (c) =>
  Effect.gen(function* () {
    // Arrange
    const setup = yield* Effect.promise(() => prepared(c, handoffFlow));
    const worker = yield* Effect.promise(() => workerAtWork(setup.world, setup.input));
    const f = { ...setup, ...worker };
    yield* Effect.promise(() => f.f.close());
    const factory = yield* f.h.service({ t3: f.t3, connectionRetryMs: 1000 });
    const beforeZero = f.t3.threads.executionReads;
    yield* TestClock.adjust(1000);
    const zeroSubscriberReads = f.t3.threads.executionReads - beforeZero;
    const first = subscribe(c, watchRun(factory.live, f.runId));
    const second = subscribe(c, watchRun(factory.live, f.runId));
    yield* Effect.promise(() => first.until((messages) => messages.length > 0));
    yield* Effect.promise(() => second.until((messages) => messages.length > 0));
    const beforeTwo = f.t3.threads.executionReads;
    yield* TestClock.adjust(1000);
    const twoSubscriberReads = f.t3.threads.executionReads - beforeTwo;
    yield* Effect.promise(() => first.stop());
    yield* Effect.promise(() => second.stop());
    const report = yield* factory.runtime.submit(workerFinal(f.blockId));
    assert(report.code === "ACCEPTED");
    allTurnsEnd(f.world, worker);
    const beforeHandoff = yield* factory.getRun(f.runId);
    assert(beforeHandoff.ok);
    expect(beforeHandoff.value.reports[0]?.completionEligibleAt).toBeNull();
    expect(f.t3.threads.launches.size).toBe(1);

    // Act
    yield* TestClock.adjust(1000);

    // Assert
    expect(zeroSubscriberReads).toBe(1);
    expect(twoSubscriberReads).toBe(zeroSubscriberReads);
    const run = yield* factory.getRun(f.runId);
    assert(run.ok);
    expect(run.value.reports[0]?.completionEligibleAt).not.toBeNull();
    expect(run.value.activations.map((activation) => activation.blockId)).toStrictEqual([
      "worker",
      "parallel-block",
    ]);
    expect(f.t3.threads.launches.size).toBe(2);
    expect(run.value.blocks.find((block) => block.blockId === "parallel-block")).toMatchObject({
      threadId: "thread-2",
    });
  }),
);

it.effect("a visit whose progress becomes overdue reaches navigation without another change", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, { connectionRetryMs: 30 * 60_000 });
    yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const subscribed = yield* Deferred.make<void>();
    const needsInput = yield* watchNavigation(f.factory.live).pipe(
      Stream.map(({ messages }) => firstRunNeedsInput(messages[0])),
      Stream.tap(() => Deferred.succeed(subscribed, undefined)),
      Stream.takeUntil((needed) => needed === true),
      Stream.runCollect,
      Effect.forkScoped,
    );
    yield* Deferred.await(subscribed);

    // Act
    yield* TestClock.adjust(4 * 60 * 60_000);

    // Assert
    expect(yield* Fiber.join(needsInput)).toStrictEqual([false, true]);
  }),
);
