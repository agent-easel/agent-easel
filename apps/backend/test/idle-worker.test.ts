import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { promptSent } from "./support/continuation.ts";
import { preparedService } from "./support/prepared-runner.ts";
import {
  allTurnsEnd,
  continuationFlow,
  handoffFlow,
  missingReport,
  resultReported,
  sentTurnBegins,
  turnBegins,
  workerAtWork,
  workingReported,
  workingReportedIdle,
  type ScenarioWorld,
  type WorkerHandle,
} from "./support/scenarios.ts";

const MINUTE = 60_000;
const manualSweepsOnly = { connectionRetryMs: 24 * 60 * MINUTE };

type Idle = {
  readonly world: ScenarioWorld;
  readonly factory: { reconcileRuns: () => Effect.Effect<{ ok: boolean }, unknown> };
};

const sweepAfter = (f: Idle, minutes: number) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(minutes * MINUTE);
    assert((yield* f.factory.reconcileRuns()).ok);
  });

const requests = (f: Idle) =>
  [...f.world.t3.threads.sends.values()].filter(({ payload }) =>
    payload.message.includes("AgentEasel Request report"),
  );

const requestedTurnEndsUndecided = (f: Idle, worker: WorkerHandle) =>
  Effect.gen(function* () {
    const asked = sentTurnBegins(f.world, worker);
    allTurnsEnd(f.world, asked);
    yield* sweepAfter(f, 0);
    return asked;
  });

it.effect("a worker idle in working for ten minutes is asked once and its result finishes", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const worker = yield* Effect.promise(() => workingReportedIdle(f.world, atWork));
    yield* sweepAfter(f, 9);
    const early = requests(f).length;

    // Act
    yield* sweepAfter(f, 1);
    yield* sweepAfter(f, 30);
    const asked = sentTurnBegins(f.world, worker);
    yield* Effect.promise(() => resultReported(f.world, asked));
    allTurnsEnd(f.world, asked);
    yield* sweepAfter(f, 0);

    // Assert
    expect(early).toBe(0);
    expect(requests(f).map(({ payload }) => payload.threadId)).toStrictEqual([worker.threadId]);
    expect(requests(f)[0]!.payload.message).toContain(`Factory Block id: ${worker.blockId}.`);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
    expect(run.value.attention).toStrictEqual([]);
    expect(
      run.value.events
        .filter((event) => event.kind === "report-recovery-requested")
        .map((event) => event.engineStatus),
    ).toStrictEqual(["attempt 1 of 2"]);
  }),
);

it.effect(
  "a worker that needs the user's input is not asked until a later turn leaves it open",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      const needsInput = {
        arguments: {
          blockId: worker.blockId,
          to: "working",
          message: "Choose the audience.",
          needsInput: true,
        },
      };
      const first = yield* Effect.promise(() => f.world.factory.runtime.submit(needsInput));
      allTurnsEnd(f.world, worker);
      yield* sweepAfter(f, 0);
      yield* sweepAfter(f, 600);
      const whileWaiting = requests(f).length;

      // Act
      const answered = turnBegins(f.world, worker, "answer-1");
      const again = yield* Effect.promise(() => f.world.factory.runtime.submit(needsInput));
      allTurnsEnd(f.world, answered);
      yield* sweepAfter(f, 0);
      yield* sweepAfter(f, 600);
      const afterSecondQuestion = requests(f).length;
      allTurnsEnd(f.world, turnBegins(f.world, worker, "answer-2"));
      yield* sweepAfter(f, 0);
      yield* sweepAfter(f, 10);

      // Assert
      expect(first).toMatchObject({
        code: "ACCEPTED",
        state: "working",
        next: "Ask the user in this turn's final message, then end the turn.",
      });
      expect(again).toMatchObject({ code: "ACCEPTED" });
      expect(again.reportId).not.toBe(first.reportId);
      expect([whileWaiting, afterSecondQuestion, requests(f).length]).toStrictEqual([0, 0, 1]);
    }),
);

it.effect.each([
  {
    held: "a background task T3 Code waits for",
    facts: { pendingBackgroundTasks: [{ taskId: "ci", kind: "command", awaited: true }] },
    released: { pendingBackgroundTasks: [] },
  },
  {
    held: "a native request",
    facts: { pendingRequestCount: 1 },
    released: { pendingRequestCount: 0 },
  },
])("the ten minutes start again after $held ends", ({ facts, released }, c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    yield* Effect.promise(() => workingReported(f.world, worker));
    allTurnsEnd(f.world, worker);
    yield* sweepAfter(f, 0);
    yield* sweepAfter(f, 9);
    f.t3.threads.recordThreadFacts(worker.threadId, facts);
    yield* sweepAfter(f, 60);
    const whileHeld = requests(f).length;

    // Act
    f.t3.threads.recordThreadFacts(worker.threadId, released);
    yield* sweepAfter(f, 0);
    yield* sweepAfter(f, 9);
    const early = requests(f).length;
    yield* sweepAfter(f, 1);

    // Assert
    expect([whileHeld, early, requests(f).length]).toStrictEqual([0, 0, 1]);
  }),
);

it.effect("two requests left undecided raise one Problem and no third request", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const worker = yield* Effect.promise(() => workingReportedIdle(f.world, atWork));
    yield* sweepAfter(f, 10);
    yield* requestedTurnEndsUndecided(f, worker);
    yield* sweepAfter(f, 10);
    const last = yield* requestedTurnEndsUndecided(f, worker);
    const before = yield* f.factory.getRun(worker.runId);

    // Act
    yield* sweepAfter(f, 10);
    yield* sweepAfter(f, 60);

    // Assert
    assert(before.ok);
    expect(before.value.attention).toStrictEqual([]);
    expect(requests(f)).toHaveLength(2);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.attention).toMatchObject([
      { kind: "missing-report", executionId: last.executionId, settledAt: null },
    ]);
    expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "missing-report" });
  }),
);

it.effect("another wake-up between requests starts a new count", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const worker = yield* Effect.promise(() => workingReportedIdle(f.world, atWork));
    yield* sweepAfter(f, 10);
    yield* requestedTurnEndsUndecided(f, worker);
    yield* sweepAfter(f, 10);
    yield* requestedTurnEndsUndecided(f, worker);

    // Act
    allTurnsEnd(f.world, turnBegins(f.world, worker, "background-work-ended"));
    yield* sweepAfter(f, 0);
    yield* sweepAfter(f, 10);

    // Assert
    expect(requests(f)).toHaveLength(3);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.attention).toStrictEqual([]);
  }),
);

it.effect("a worker that never reported has one Problem at once and is still asked", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const worker = yield* Effect.promise(() => missingReport(f.world, atWork));

    // Act
    yield* sweepAfter(f, 10);
    yield* requestedTurnEndsUndecided(f, worker);
    yield* sweepAfter(f, 10);
    yield* requestedTurnEndsUndecided(f, worker);
    yield* sweepAfter(f, 60);

    // Assert
    expect(requests(f)).toHaveLength(2);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.attention).toMatchObject([{ id: worker.missing.id, settledAt: null }]);
    expect(run.value.recoveries.map((recovery) => recovery.attentionId)).toStrictEqual([
      worker.missing.id,
      null,
    ]);
  }),
);

it.effect("a restart keeps the time a worker has already been idle", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    yield* Effect.promise(() => workingReportedIdle(f.world, atWork));
    yield* sweepAfter(f, 6);
    yield* f.close;
    yield* TestClock.adjust(4 * MINUTE);

    // Act
    const recovered = yield* f.reopen;
    assert((yield* recovered.reconcileRuns()).ok);

    // Assert
    expect(requests(f)).toHaveLength(1);
  }),
);

it.effect("a turn that starts before the request is sent cancels it", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const worker = yield* Effect.promise(() => workingReportedIdle(f.world, atWork));
    f.t3.contract.support.sendProofFails = true;
    yield* sweepAfter(f, 10);

    // Act
    const replying = turnBegins(f.world, worker, "user-reply");
    f.t3.contract.support.sendProofFails = false;
    yield* sweepAfter(f, 0);
    yield* Effect.promise(() => resultReported(f.world, replying));
    allTurnsEnd(f.world, replying);
    yield* sweepAfter(f, 0);

    // Assert
    expect(requests(f)).toHaveLength(0);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.intents.find((intent) => intent.kind === "send")).toMatchObject({
      state: "cancelled",
      problem: "cancelled:thread-activity",
    });
    expect(run.value.blocks[0]).toMatchObject({ state: "finished" });
  }),
);

it.effect("an idle Continuation is asked on its worker's thread under its own Block id", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, continuationFlow, manualSweepsOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    yield* Effect.promise(() => resultReported(f.world, worker));
    const prompt = yield* Effect.promise(() => promptSent(f.world, worker));
    const prompted = sentTurnBegins(f.world, worker);
    yield* Effect.promise(() =>
      workingReported(f.world, { ...prompted, blockId: prompt.blockId, flowBlockId: "spec" }),
    );
    allTurnsEnd(f.world, prompted);
    yield* sweepAfter(f, 0);

    // Act
    yield* sweepAfter(f, 10);

    // Assert
    expect(requests(f).map(({ payload }) => payload.threadId)).toStrictEqual([worker.threadId]);
    expect(requests(f)[0]!.payload.message).toContain(`Factory Block id: ${prompt.blockId}.`);
  }),
);

it.effect("a Run the user settled asks its idle worker nothing", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, manualSweepsOnly);
    const atWork = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const worker = yield* Effect.promise(() => workingReportedIdle(f.world, atWork));
    assert((yield* f.factory.settleRun(worker.runId, {})).ok);

    // Act
    yield* sweepAfter(f, 60);

    // Assert
    expect(requests(f)).toHaveLength(0);
  }),
);
