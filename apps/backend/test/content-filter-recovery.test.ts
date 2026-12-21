import { DatabaseSync } from "node:sqlite";
import {
  CONTENT_FILTER_PROBLEM_MESSAGE,
  isContentFilterProblemMessage,
} from "@agent-easel/contracts";
import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { promptSent } from "./support/continuation.ts";
import { prepared, preparedService } from "./support/prepared-runner.ts";
import {
  queuedContinuationFlow,
  observeFor,
  report,
  workerHandle,
  allTurnsEnd,
  changesRequested,
  correctionReviewFlow,
  handoffFlow,
  singleWorkerFlow,
  resultHeld,
  nextSend,
  resultReleasedToHumanReview,
  resultReported,
  sentTurnBegins,
  turnBegins,
  workingReported,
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

    const retry = sentTurnBegins(f.world, worker);
    f.t3.threads.failureReasons.set(retry.threadId + ":" + retry.executionId, "content-filter");
    allTurnsEnd(f.world, retry, "failed");
    f.t3.threads.loseSendReply = false;
    yield* f.close;
    const recovered = yield* f.reopen;
    assert((yield* recovered.reconcileRuns()).ok);

    const run = yield* recovered.getRun(worker.runId);
    // Assert
    assert(run.ok);
    expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toEqual([]);
    expect(
      run.value.events.filter((e) => e.kind === "content-filter-retry-scheduled"),
    ).toHaveLength(2);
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

it.effect("manual completion during a filter delay settles the Run", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, singleWorkerFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { threadId, executionId, runId } = worker;
    const threads = f.t3.threads;
    threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    const manual = turnBegins(f.world, worker, "manual");
    yield* Effect.promise(() => resultReported(f.world, manual));
    yield* TestClock.adjust(10000);
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);

    // Assert
    expect(threads.sends.size).toBe(0);
    expect(run.value.lifecycle).toBe("settled");
  }),
);

it.effect(
  "unknown delegated settlement holds a due retry until the same failure is verified",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, singleWorkerFlow, scheduledOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      const { threadId, executionId, runId } = worker;
      const threads = f.t3.threads;
      threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      assert((yield* f.factory.reconcileRuns()).ok);

      // Act
      threads.delegatedSettlements.delete(JSON.stringify([threadId, executionId]));
      yield* TestClock.adjust(10000);
      assert((yield* f.factory.reconcileRuns()).ok);
      const held = threads.sends.size;
      threads.answerDelegatedWait(threadId, executionId, "settled", "failed");
      assert((yield* f.factory.reconcileRuns()).ok);
      const run = yield* f.factory.getRun(runId);
      assert(run.ok);

      // Assert
      expect(held).toBe(0);
      expect(threads.sends.size).toBe(1);
      expect(run.value.attention).toEqual([]);
    }),
);

it.effect("a temporary delegated wait leaves no generic Problem during recovery", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, singleWorkerFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { threadId, executionId, runId } = worker;
    const threads = f.t3.threads;
    threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    threads.answerDelegatedWait(threadId, executionId, "pending", "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    threads.answerDelegatedWait(threadId, executionId, "settled", "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);

    // Assert
    expect(run.value.events.some((e) => e.kind === "content-filter-retry-scheduled")).toBe(true);
    expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
  }),
);

it.effect("a finished report cancels recovery without reopening the same failure", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, singleWorkerFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { threadId, executionId, runId } = worker;
    const threads = f.t3.threads;
    threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    yield* Effect.promise(() => resultHeld(f.world, worker));
    yield* TestClock.adjust(10000);
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);

    // Assert
    expect(threads.sends.size).toBe(0);
    expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
  }),
);

it.effect("a queued arrival does not block recovery of the current Continuation prompt", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, queuedContinuationFlow, scheduledOnly);
    const worker = yield* Effect.promise(async () => {
      const worker = await workerAtWork(f.world, f.input);
      await resultReported(f.world, worker);
      await promptSent(f.world, worker);
      const parallelRun = await observeFor(
        "observe Parallel work",
        f.world,
        worker.runId,
        (detail) =>
          detail.blocks.some((block) => block.blockId === "parallel-block" && block.threadId),
      );
      const parallel = workerHandle(f.world, parallelRun, "parallel-block");
      await f.t3.threads.recordLaunchedThread(parallel.threadId);
      assert(
        (await report(f.world, parallel, {
          to: "finished",
          exit: "done",
          message: "Security notes ready.",
        })) === "ACCEPTED",
      );
      allTurnsEnd(f.world, parallel);
      await observeFor("observe the wait", f.world, worker.runId, (detail) =>
        detail.continuationVisits.some((visit) => visit.state === "queued"),
      );

      const turn = sentTurnBegins(f.world, worker);
      f.t3.threads.failureReasons.set(turn.threadId + ":" + turn.executionId, "content-filter");
      allTurnsEnd(f.world, turn, "failed");

      return worker;
    });

    // Act
    assert((yield* f.factory.reconcileRuns()).ok);
    yield* TestClock.adjust(10000);
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(worker.runId);

    // Assert
    assert(run.ok);
    expect(
      run.value.events.some(
        (e) => e.kind === "content-filter-retry-scheduled" && e.blockId === "spec",
      ),
    ).toBe(true);
    expect([...f.t3.threads.sends.values()].at(-1)?.payload.message).toContain(
      "Continue the current Block",
    );
  }),
);

it.effect(
  "a report during delegated wait settles the observed filter failure before scheduling",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, handoffFlow, scheduledOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      const { runId, threadId, executionId } = worker;
      const threads = f.t3.threads;
      threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      threads.answerDelegatedWait(threadId, executionId, "pending", "failed");
      assert((yield* f.factory.reconcileRuns()).ok);

      // Act
      yield* Effect.promise(() => resultHeld(f.world, worker));
      threads.answerDelegatedWait(threadId, executionId, "settled", "failed");
      assert((yield* f.factory.reconcileRuns()).ok);
      yield* TestClock.adjust(10000);
      assert((yield* f.factory.reconcileRuns()).ok);
      const run = yield* f.factory.getRun(runId);
      assert(run.ok);

      // Assert
      expect(threads.sends.size).toBe(0);
      expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
      expect(run.value.reports[0]?.completionEligibleAt).toEqual(expect.any(String));
    }),
);

it.effect("a filter failure after a finished report still holds the result", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { runId, threadId, executionId } = worker;
    const threads = f.t3.threads;
    threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
    yield* Effect.promise(() => resultHeld(f.world, worker));

    // Act
    allTurnsEnd(f.world, worker, "failed");
    assert((yield* f.factory.reconcileRuns()).ok);
    yield* TestClock.adjust(10000);
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);

    // Assert
    expect(threads.sends.size).toBe(0);
    expect(run.value.attention.filter((a) => !a.settledAt)).toMatchObject([
      { kind: "execution-failed", executionId },
    ]);
    expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  }),
);

it.effect("a cancelled retry restores a temporarily suppressed filter Problem", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { runId, threadId, executionId } = worker;
    const threads = f.t3.threads;
    threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    threads.recordThreadFacts(threadId, { pendingRequestCount: 1 });
    assert((yield* f.factory.reconcileRuns()).ok);
    threads.recordThreadFacts(threadId, { pendingRequestCount: 0 });
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    const scheduled = yield* f.factory.getRun(runId);
    assert(scheduled.ok);
    threads.recordThreadFacts(threadId, { pendingRequestCount: 1 });
    assert((yield* f.factory.reconcileRuns()).ok);
    threads.recordThreadFacts(threadId, { pendingRequestCount: 0 });
    assert((yield* f.factory.reconcileRuns()).ok);
    yield* TestClock.adjust(10000);
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);

    // Assert
    expect(threads.sends.size).toBe(0);
    expect(scheduled.value.events.some((e) => e.kind === "content-filter-retry-scheduled")).toBe(
      true,
    );
    expect(scheduled.value.attention.filter((a) => !a.settledAt)).toEqual([]);
    expect(run.value.events.some((e) => e.kind === "operation-cancelled")).toBe(true);
    expect(run.value.attention.filter((a) => !a.settledAt)).toMatchObject([
      { kind: "execution-failed", executionId },
    ]);
  }),
);

it.effect(
  "a queued turn cancelled before start preserves settlement of the earlier filter failure",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, handoffFlow, scheduledOnly);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      const { runId, threadId, executionId } = worker;
      const threads = f.t3.threads;
      threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
      allTurnsEnd(f.world, worker, "failed");
      threads.recordThreadFacts(threadId, { pendingRequestCount: 1 });
      assert((yield* f.factory.reconcileRuns()).ok);
      threads.recordThreadFacts(threadId, { pendingRequestCount: 0 });
      assert((yield* f.factory.reconcileRuns()).ok);

      // Act
      threads.queueUserMessage(threadId, "queued");
      yield* Effect.promise(() => resultHeld(f.world, worker));
      assert((yield* f.factory.reconcileRuns()).ok);
      threads.queuedRunCancelled(threadId, "queued", { startedAt: null });
      assert((yield* f.factory.reconcileRuns()).ok);
      yield* TestClock.adjust(10000);
      assert((yield* f.factory.reconcileRuns()).ok);
      const run = yield* f.factory.getRun(runId);
      assert(run.ok);

      // Assert
      expect(threads.sends.size).toBe(0);
      expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
      expect(run.value.reports[0]?.completionEligibleAt).toEqual(expect.any(String));
    }),
);

it.effect("a working report settles a hidden filter failure even if its retry is cancelled", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, handoffFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { runId, threadId, executionId } = worker;
    const threads = f.t3.threads;
    threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
    allTurnsEnd(f.world, worker, "failed");
    threads.recordThreadFacts(threadId, { pendingRequestCount: 1 });
    assert((yield* f.factory.reconcileRuns()).ok);
    threads.recordThreadFacts(threadId, { pendingRequestCount: 0 });
    assert((yield* f.factory.reconcileRuns()).ok);

    // Act
    yield* Effect.promise(() => workingReported(f.world, worker));
    threads.recordThreadFacts(threadId, { pendingRequestCount: 1 });
    assert((yield* f.factory.reconcileRuns()).ok);
    threads.recordThreadFacts(threadId, { pendingRequestCount: 0 });
    assert((yield* f.factory.reconcileRuns()).ok);
    yield* TestClock.adjust(10000);
    assert((yield* f.factory.reconcileRuns()).ok);
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);

    // Assert
    expect(threads.sends.size).toBe(0);
    expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
    expect(run.value.events.some((e) => e.kind === "operation-cancelled")).toBe(true);
    expect(run.value.blocks[0]?.state).toBe("working");
  }),
);

it("a report settles an upgraded filter failure without a historical failure event", async (c) => {
  // Arrange
  const f = await prepared(c, handoffFlow);
  const worker = await workerAtWork(f.world, f.input);
  const { threadId, executionId, runId } = worker;
  allTurnsEnd(f.world, worker, "failed");
  assert((await f.f.reconcileRuns()).ok);
  await f.f.close();
  {
    using db = new DatabaseSync(f.h.databasePath);
    db.prepare(
      "DELETE FROM run_events WHERE run_id=? AND kind='execution-observed' AND engine_status='failed'",
    ).run(runId);
    db.prepare("UPDATE run_executions SET failure_reason=NULL WHERE run_id=?").run(runId);
  }
  f.t3.threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
  f.t3.threads.answerDelegatedWait(threadId, executionId, "pending", "failed");
  await f.reopen();
  assert((await f.f.reconcileRuns()).ok);

  // Act
  await resultHeld(f.world, worker);
  f.t3.threads.answerDelegatedWait(threadId, executionId, "settled", "failed");
  assert((await f.f.reconcileRuns()).ok);
  const run = await f.f.getRun(runId);

  // Assert
  assert(run.ok);
  expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
  expect(run.value.reports[0]?.completionEligibleAt).toEqual(expect.any(String));
});

it.effect("working reports during delegated waits allow both eligible filter retries", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, singleWorkerFlow, scheduledOnly);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    const { threadId, runId } = worker;
    const threads = f.t3.threads;
    const settleAfterWorkingReport = (executionId: string) =>
      Effect.gen(function* () {
        threads.failureReasons.set(threadId + ":" + executionId, "content-filter");
        allTurnsEnd(f.world, worker, "failed");
        threads.answerDelegatedWait(threadId, executionId, "pending", "failed");
        assert((yield* f.factory.reconcileRuns()).ok);
        yield* Effect.promise(() => workingReported(f.world, worker, "Waiting on " + executionId));
        threads.answerDelegatedWait(threadId, executionId, "settled", "failed");
        assert((yield* f.factory.reconcileRuns()).ok);
      });

    // Act
    yield* settleAfterWorkingReport(worker.executionId);
    expect(threads.sends.size).toBe(0);
    yield* TestClock.adjust(10_000);
    assert((yield* f.factory.reconcileRuns()).ok);
    expect(threads.sends.size).toBe(1);
    const retry = [...threads.sends.values()][0]!.reference.runId;
    sentTurnBegins(f.world, worker);
    yield* settleAfterWorkingReport(retry);
    yield* TestClock.adjust(60_000);
    assert((yield* f.factory.reconcileRuns()).ok);

    // Assert
    const run = yield* f.factory.getRun(runId);
    assert(run.ok);
    expect(threads.sends.size).toBe(2);
    expect(run.value.attention.filter((a) => !a.settledAt)).toEqual([]);
  }),
);
