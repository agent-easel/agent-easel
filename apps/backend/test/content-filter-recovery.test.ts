import {
  CONTENT_FILTER_PROBLEM_MESSAGE,
  isContentFilterProblemMessage,
} from "@agent-easel/contracts";
import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { preparedService } from "./support/prepared-runner.ts";
import {
  allTurnsEnd,
  changesRequested,
  correctionReviewFlow,
  handoffFlow,
  nextSend,
  resultReleasedToHumanReview,
  resultReported,
  sentTurnBegins,
  turnBegins,
  workerAtWork,
} from "./support/scenarios.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const scheduledOnly = { connectionRetryMs: DAY };

it.effect(
  "a filter failure followed by a completed turn finishes the Block without the owner's attention",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, handoffFlow, scheduledOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      expect(f.t3.threads.failureReasonReads).toBe(0);

      f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
      allTurnsEnd(f.world, worker, "failed");

      // Act
      assert((yield* f.factory.reconcileRuns()).ok);
      expect(f.t3.threads.failureReasonReads).toBe(1);

      const beforeDelay = yield* f.factory.getRun(worker.runId);
      assert(beforeDelay.ok);
      expect(
        beforeDelay.value.attention.filter((a) => a.kind === "execution-failed"),
      ).toStrictEqual([]);
      expect(beforeDelay.value.blocks[0]).toMatchObject({ state: "working", problem: null });
      expect(
        beforeDelay.value.events.some(
          (e) => e.kind === "content-filter-retry-scheduled" && e.engineStatus === "attempt 1 of 2",
        ),
      ).toBe(true);
      expect(f.t3.threads.sends.size).toBe(0);

      const continueSent = nextSend(f.world);
      yield* TestClock.adjust(10_000);
      const payload = yield* Effect.promise(() => continueSent);
      expect(payload.threadId).toBe(worker.threadId);
      expect(payload.freshContext).toBeUndefined();
      expect(payload.message).toContain("Continue the current Block from where you stopped");
      expect(payload.message).toContain("do not repeat completed side effects");
      expect(payload.message).not.toContain("Improve search");

      sentTurnBegins(f.world, worker);
      yield* Effect.promise(() =>
        resultReported(f.world, worker, { message: "Completed after filter retry." }),
      );
      allTurnsEnd(f.world, worker, "completed");
      assert((yield* f.factory.reconcileRuns()).ok);

      // Assert
      const after = yield* f.factory.getRun(worker.runId);
      assert(after.ok);
      expect(after.value.attention.filter((a) => a.kind === "execution-failed")).toStrictEqual([]);
      expect(after.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
      expect(f.t3.threads.failureReasonReads).toBe(1);
    }),
);

it.effect(
  "two failed attempts produce one Problem with the content-filter reason and no third message, and a later completed turn settles it",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, handoffFlow, scheduledOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));

      f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      assert((yield* f.factory.reconcileRuns()).ok);

      // Act
      const firstSend = nextSend(f.world);
      yield* TestClock.adjust(10_000);
      yield* Effect.promise(() => firstSend);
      const retry1RunId = [...f.t3.threads.sends.values()][0]!.reference.runId;

      sentTurnBegins(f.world, worker);
      f.t3.threads.failureReasons.set(`${worker.threadId}:${retry1RunId}`, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      assert((yield* f.factory.reconcileRuns()).ok);

      const afterAttempt1Failure = yield* f.factory.getRun(worker.runId);
      assert(afterAttempt1Failure.ok);
      expect(
        afterAttempt1Failure.value.attention.filter((a) => a.kind === "execution-failed"),
      ).toStrictEqual([]);
      expect(
        afterAttempt1Failure.value.events.some(
          (e) => e.kind === "content-filter-retry-scheduled" && e.engineStatus === "attempt 2 of 2",
        ),
      ).toBe(true);

      yield* TestClock.adjust(59_000);
      assert((yield* f.factory.reconcileRuns()).ok);
      expect(f.t3.threads.sends.size).toBe(1);

      const secondSend = nextSend(f.world);
      yield* TestClock.adjust(1_000);
      yield* Effect.promise(() => secondSend);
      expect(f.t3.threads.sends.size).toBe(2);
      const retry2RunId = [...f.t3.threads.sends.values()][1]!.reference.runId;

      sentTurnBegins(f.world, worker);
      f.t3.threads.failureReasons.set(`${worker.threadId}:${retry2RunId}`, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      assert((yield* f.factory.reconcileRuns()).ok);

      // Assert
      const exhausted = yield* f.factory.getRun(worker.runId);
      assert(exhausted.ok);
      const problems = exhausted.value.attention.filter((a) => a.kind === "execution-failed");
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatchObject({
        executionId: retry2RunId,
        settledAt: null,
        message: CONTENT_FILTER_PROBLEM_MESSAGE,
      });
      expect(isContentFilterProblemMessage(problems[0]!.message)).toBe(true);
      expect(exhausted.value.blocks[0]).toMatchObject({
        state: "error",
        problem: "execution-failed",
      });

      yield* TestClock.adjust(120_000);
      assert((yield* f.factory.reconcileRuns()).ok);
      expect(f.t3.threads.sends.size).toBe(2);

      turnBegins(f.world, worker, "manual-continue");
      allTurnsEnd(f.world, worker, "completed");
      assert((yield* f.factory.reconcileRuns()).ok);
      const settled = yield* f.factory.getRun(worker.runId);
      assert(settled.ok);
      expect(settled.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
        settledAt: expect.any(String),
        settlementReason: "completed",
      });
    }),
);

it.effect("an ordinary provider failure sends no message and looks as it does today", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    allTurnsEnd(f.world, worker, "failed");

    // Act
    assert((yield* f.factory.reconcileRuns()).ok);
    yield* TestClock.adjust(120_000);
    assert((yield* f.factory.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(0);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
      executionId: worker.executionId,
      settledAt: null,
      message: null,
    });
  }),
);

it.effect("a restart before an attempt neither duplicates a message nor loses the schedule", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));

    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    expect(f.t3.threads.sends.size).toBe(0);

    // Act
    yield* f.close;
    const recovered = yield* f.reopen;
    assert((yield* recovered.reconcileRuns()).ok);
    expect(f.t3.threads.sends.size).toBe(0);

    const firstSend = nextSend(f.world);
    yield* TestClock.adjust(10_000);
    yield* Effect.promise(() => firstSend);

    // Assert
    expect(f.t3.threads.sends.size).toBe(1);
  }),
);

it.effect("a restart during an uncertain send replays with the same key without duplicating", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));

    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    f.t3.threads.loseSendReply = true;
    yield* TestClock.adjust(10_000);
    assert((yield* f.factory.reconcileRuns()).ok);
    expect(f.t3.threads.sends.size).toBe(1);

    f.t3.threads.loseSendReply = false;
    yield* f.close;
    const recovered = yield* f.reopen;
    assert((yield* recovered.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(1);
  }),
);

it.effect("a restart after exhausting attempts does not reset the limit", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));

    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    const send1 = nextSend(f.world);
    yield* TestClock.adjust(10_000);
    yield* Effect.promise(() => send1);
    const retry1 = [...f.t3.threads.sends.values()][0]!.reference.runId;

    sentTurnBegins(f.world, worker);
    f.t3.threads.failureReasons.set(`${worker.threadId}:${retry1}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    const send2 = nextSend(f.world);
    yield* TestClock.adjust(60_000);
    yield* Effect.promise(() => send2);
    const retry2 = [...f.t3.threads.sends.values()][1]!.reference.runId;

    sentTurnBegins(f.world, worker);
    f.t3.threads.failureReasons.set(`${worker.threadId}:${retry2}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    yield* f.close;
    const recovered = yield* f.reopen;
    assert((yield* recovered.reconcileRuns()).ok);
    yield* TestClock.adjust(120_000);
    assert((yield* recovered.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(2);
    const run = yield* recovered.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toMatchObject([
      { executionId: retry2, message: CONTENT_FILTER_PROBLEM_MESSAGE },
    ]);
  }),
);

it.effect("new thread activity during the delay cancels the pending attempt", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    f.t3.threads.queueUserMessage(worker.threadId, "user-queued-turn");
    yield* TestClock.adjust(10_000);
    assert((yield* f.factory.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(0);
    const run = yield* f.factory.getRun(worker.runId);
    assert(run.ok);
    expect(run.value.events.some((e) => e.kind === "operation-cancelled")).toBe(true);
  }),
);

it.effect("an accepted finished report during the delay cancels the pending attempt", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    yield* Effect.promise(() =>
      resultReported(f.world, worker, { message: "Finished before delay elapsed." }),
    );
    yield* TestClock.adjust(10_000);
    assert((yield* f.factory.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(0);
  }),
);

it.effect("Archive during the delay cancels the pending attempt", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    assert((yield* f.factory.archiveRun(worker.runId)).ok);
    yield* TestClock.adjust(10_000);
    assert((yield* f.factory.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(0);
  }),
);

it.effect("Settle during the delay cancels the pending attempt", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    assert((yield* f.factory.settleRun(worker.runId, { stopWorkers: true })).ok);
    yield* TestClock.adjust(10_000);
    assert((yield* f.factory.reconcileRuns()).ok);

    // Assert
    expect(f.t3.threads.sends.size).toBe(0);
  }),
);

it.effect(
  "T3 Code unavailability during the delay holds the attempt and re-evaluates after reconnecting",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, handoffFlow, scheduledOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      assert((yield* f.factory.reconcileRuns()).ok);

      // Act
      f.t3.connection.available = false;
      yield* TestClock.adjust(10_000);
      assert((yield* f.factory.reconcileRuns()).ok);
      expect(f.t3.threads.sends.size).toBe(0);

      f.t3.connection.available = true;
      assert((yield* f.factory.reconcileRuns()).ok);

      // Assert
      expect(f.t3.threads.sends.size).toBe(1);
    }),
);

it.effect("a new activation of the same Block starts with a fresh limit", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, correctionReviewFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));

    f.t3.threads.failureReasons.set(`${worker.threadId}:${worker.executionId}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    const send1 = nextSend(f.world);
    yield* TestClock.adjust(10_000);
    yield* Effect.promise(() => send1);
    const retry1 = [...f.t3.threads.sends.values()][0]!.reference.runId;
    sentTurnBegins(f.world, worker);
    f.t3.threads.failureReasons.set(`${worker.threadId}:${retry1}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    const send2 = nextSend(f.world);
    yield* TestClock.adjust(60_000);
    yield* Effect.promise(() => send2);
    const retry2 = [...f.t3.threads.sends.values()][1]!.reference.runId;
    sentTurnBegins(f.world, worker);
    f.t3.threads.failureReasons.set(`${worker.threadId}:${retry2}`, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    const manual = turnBegins(f.world, worker, "manual-activation-1");
    yield* Effect.promise(() => resultReported(f.world, manual));
    const review = yield* Effect.promise(() => resultReleasedToHumanReview(f.world, manual));
    const activation2 = yield* Effect.promise(() =>
      changesRequested(f.world, review, worker, "Please refine."),
    );

    // Act
    f.t3.threads.failureReasons.set(
      `${activation2.threadId}:${activation2.executionId}`,
      "content-filter",
    );
    allTurnsEnd(f.world, activation2, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    const activation2Retry = nextSend(f.world);
    yield* TestClock.adjust(10_000);
    yield* Effect.promise(() => activation2Retry);

    // Assert
    expect(f.t3.threads.sends.size).toBe(4);
  }),
);
