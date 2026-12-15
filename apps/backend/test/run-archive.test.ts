import { assert, expect, it } from "@effect/vitest";
import type { RunDetail } from "@agent-easel/contracts";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { prepared, preparedServer } from "./support/prepared-runner.ts";
import type { ControlledT3 } from "./support/controlled-t3.ts";
import { launchedBlockId, nextThreadInterrupt } from "./support/run-worker.ts";
import {
  archived,
  expireAuthorizationAtStop,
  handoffFlow,
  humanReviewFlow,
  parallelJoinFlow,
  queuedTurnStarts,
  resultReleasedToHumanReview,
  resultReleasedToSameWorker,
  resultHeld,
  resultReported,
  sentTurnBegins,
  twoWorkersStarted,
  workerAtWork,
  workerFinal,
  workerLaunched,
  workerWorking,
  type ScenarioWorld,
  type WorkerHandle,
} from "./support/scenarios.ts";

const archiveStopEvents = (run: RunDetail) =>
  run.events
    .filter((event) => event.kind.startsWith("worker-stop-"))
    .map(({ kind, executionId, causeId }) => ({ kind, executionId, causeId }));

function sendReplyHeld(t3: ControlledT3) {
  const send = t3.threads.sendMessage.bind(t3.threads);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const accepted = new Promise<string>((resolve) => {
    t3.threads.sendMessage = async (target, payload) => {
      t3.threads.sendMessage = send;
      const reference = await send(target, payload);
      resolve(reference.runId);
      await held;
      return reference;
    };
  });
  return { accepted, release: () => release() };
}

const sendAcknowledged = async (world: ScenarioWorld, runId: string) => {
  const run = await world.factory.getRun(runId);
  return run.ok && run.value.intents.some((i) => i.kind === "send" && i.state === "acknowledged");
};

function sendAcknowledgedDuringRead(
  world: ScenarioWorld,
  worker: WorkerHandle,
  releaseReply: () => void,
) {
  const { threads } = world.t3;
  const read = threads.readExecution.bind(threads);
  threads.readExecution = async (target, threadId) => {
    if (threadId !== worker.threadId) return read(target, threadId);
    threads.readExecution = read;
    releaseReply();
    await expect.poll(() => sendAcknowledged(world, worker.runId)).toBe(true);
    return read(target, threadId);
  };
}

function secondLaunchHeld(t3: ControlledT3) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const reached = new Promise<void>((resolve) => {
    t3.threads.beforeLaunch = async () => {
      if (!t3.threads.launches.size) return;
      delete t3.threads.beforeLaunch;
      resolve();
      await held;
    };
  });
  return { reached, release: () => release() };
}

async function revisitAcknowledged(world: ScenarioWorld, worker: WorkerHandle) {
  const sent = world.t3.threads.nextSend();
  await resultReported(world, worker);
  await resultReleasedToSameWorker(world, worker);
  await sent;
  const revisitRun = [...world.t3.threads.sends.values()].at(-1)?.reference.runId;
  assert(revisitRun);
  return revisitRun;
}

it("archiving closes the gate, cancels the unsent handoff and archives the Run at once", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  const result = await f.f.archiveRun(f.runId);

  // Assert
  assert(result.ok);
  expect(result.value).toMatchObject({ lifecycle: "archived", gateOpen: false });
  expect(result.value.intents).toContainEqual(
    expect.objectContaining({ blockId: "parallel-block", kind: "handoff", state: "cancelled" }),
  );
  expect(result.value.events.at(-1)?.kind).toBe("run-archived");
});

it("archiving a working Run requests interruption of its worker thread without waiting for it to stop", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const interrupt = nextThreadInterrupt(f.t3);

  // Act
  const result = await f.f.archiveRun(f.runId);

  // Assert
  assert(result.ok);
  expect(result.value.lifecycle).toBe("archived");
  expect(result.value.blocks[0]?.state).toBe("stopped");
  await interrupt;
  expect(f.t3.threads.threadStops.map((stop) => stop.threadId)).toStrictEqual(["thread-1"]);
});

it("an Archive interrupt rejected for expired authorization is sent with its key after reauthorization", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const rejected = expireAuthorizationAtStop(f.t3);
  assert((await f.f.archiveRun(f.runId)).ok);
  const rejectedKey = await rejected;
  assert((await f.f.reconcileRuns()).ok);
  expect(f.t3.threads.threadStops).toStrictEqual([]);

  // Act
  f.t3.connection.approve("replacement-grant");
  assert((await f.f.reconcileRuns()).ok);
  assert((await f.f.reconcileRuns()).ok);

  // Assert
  expect(f.t3.threads.threadStops).toStrictEqual([
    { threadId: f.threadId, clientRequestId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent with its key by a restarted backend after reauthorization", async (c) => {
  // Arrange
  const { h, f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  await f.close();

  // Act
  t3.connection.approve("replacement-grant");
  const restored = await h.open({ t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restored.close());
  assert((await restored.reconcileRuns()).ok);
  assert((await restored.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await restored.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: worker.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is withdrawn when the user starts another turn before reauthorization", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  assert((await f.reconcileRuns()).ok);
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  t3.threads.beginThreadRun(worker.threadId, "user-turn");

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-withdrawn", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization targets the revisit T3 Code has not shown yet and is sent after reauthorization", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const sent = t3.threads.nextSend();
  await resultReported(world, worker);
  await resultReleasedToSameWorker(world, worker);
  await sent;
  assert((await f.reconcileRuns()).ok);
  const revisit = sentTurnBegins(world, worker);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisit.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization targets the running worker turn, not a queued user turn, and is sent while that turn runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  t3.threads.queueUserMessage(worker.threadId, "user-turn");
  assert((await f.reconcileRuns()).ok);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: worker.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is withdrawn when a user turn queued before Archive starts before reauthorization", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  t3.threads.queueUserMessage(worker.threadId, "user-turn");
  assert((await f.reconcileRuns()).ok);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  queuedTurnStarts(world, worker, "user-turn");

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-withdrawn", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent when T3 Code shows its turn active without listing recent runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown?.activeRunId === worker.executionId);
  t3.threads.executionObservations.set(worker.threadId, { ...shown, recentRuns: [] });

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent to its own worker when two workers share an execution id", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, parallelJoinFlow);
  t3.threads.sharedLaunchRunId = "shared-execution";
  const [first, second] = await twoWorkersStarted(world, input);
  const rejected = expireAuthorizationAtStop(t3, () => second.threadId);
  assert((await f.archiveRun(first.runId)).ok);
  const rejectedKey = await rejected;

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: first.threadId, clientRequestId: expect.not.stringMatching(rejectedKey) },
    { threadId: second.threadId, clientRequestId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent to a recovered revisit T3 Code first showed queued", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  t3.threads.loseSendReply = true;
  const sent = t3.threads.nextSend();
  await resultReported(world, worker);
  await resultReleasedToSameWorker(world, worker);
  await sent;
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  const revisitRun = [...t3.threads.sends.values()].at(-1)?.reference.runId;
  assert(revisitRun);
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  t3.threads.loseSendReply = false;
  assert((await f.reconcileRuns()).ok);
  const revisit = queuedTurnStarts(world, worker, revisitRun);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisit.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is neither sent nor withdrawn while a queued user turn follows user work with a native request, and is withdrawn once that work settles", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown);
  const recentRuns = [
    { runId: worker.executionId, status: "completed", ordinal: 1 },
    { runId: "user-turn", status: "completed" },
    { runId: "user-queued", status: "queued" },
  ];
  t3.threads.executionObservations.set(worker.threadId, {
    ...shown,
    activeRunId: null,
    latestRunId: "user-queued",
    pendingRequestCount: 1,
    recentRuns,
  });
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  t3.threads.executionObservations.set(worker.threadId, {
    ...shown,
    activeRunId: null,
    latestRunId: "user-queued",
    pendingRequestCount: 0,
    recentRuns,
  });
  t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "settled", "completed");
  t3.threads.answerDelegatedWait(worker.threadId, "user-turn", "settled", "completed");
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-withdrawn", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent when the worker's ended turn still has delegated work behind a queued user turn", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.threads.queueUserMessage(worker.threadId, "user-turn");
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "pending", "completed");

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: worker.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent when T3 Code names no latest run and lists only the worker's turn with delegated work", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "pending", "completed");
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown);
  const { latestRunId: _latestRunId, ...unnamed } = shown;
  t3.threads.executionObservations.set(worker.threadId, unnamed);

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: worker.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization waits while its revisit is queued behind unfinished user work and is sent once the revisit runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.beginThreadRun(worker.threadId, "user-turn");
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  t3.threads.endThreadRun(worker.threadId, "user-turn");
  t3.threads.answerDelegatedWait(worker.threadId, "user-turn", "pending", "completed");
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  t3.threads.answerDelegatedWait(worker.threadId, "user-turn", "settled", "completed");
  queuedTurnStarts(world, worker, revisitRun);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is kept, not spent, while its revisit is only queued", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is kept while its revisit's send reply is outstanding and is sent once the send is acknowledged", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const reply = sendReplyHeld(t3);
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  await resultHeld(world, worker);
  const revisitRun = await reply.accepted;
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  queuedTurnStarts(world, worker, revisitRun);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  reply.release();
  await expect.poll(() => sendAcknowledged(world, worker.runId)).toBe(true);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent when its revisit's send is acknowledged while the replay reads the thread", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const reply = sendReplyHeld(t3);
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  await resultHeld(world, worker);
  const revisitRun = await reply.accepted;
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  queuedTurnStarts(world, worker, revisitRun);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  sendAcknowledgedDuringRead(world, worker, reply.release);

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is sent when the worker's ended turn still has delegated work and a native request behind a queued user turn", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.threads.queueUserMessage(worker.threadId, "user-turn");
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "pending", "completed");
  t3.threads.recordThreadFacts(worker.threadId, { pendingRequestCount: 1 });

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: worker.executionId, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is not sent against a user turn's native request while its revisit is queued, and is sent once the revisit runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.beginThreadRun(worker.threadId, "user-turn");
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  t3.threads.endThreadRun(worker.threadId, "user-turn");
  t3.threads.recordThreadFacts(worker.threadId, { pendingRequestCount: 1 });
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  t3.threads.recordThreadFacts(worker.threadId, { pendingRequestCount: 0 });
  queuedTurnStarts(world, worker, revisitRun);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is kept while its queued revisit is the latest run T3 Code leaves out of recent runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown?.latestRunId === revisitRun);
  t3.threads.executionObservations.set(worker.threadId, {
    ...shown,
    recentRuns: shown.recentRuns.filter((entry) => entry.runId !== revisitRun),
  });
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is not sent when T3 Code names no latest run and only a thread-wide native request suggests the worker's settled turn is unfinished", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  t3.threads.queueUserMessage(worker.threadId, "user-turn");
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown);
  const { latestRunId: _latestRunId, ...unnamed } = shown;
  t3.threads.executionObservations.set(worker.threadId, { ...unnamed, pendingRequestCount: 1 });

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization keeps its retry for a queued revisit when the settled turn's delegated wait answers unknown, and is sent once the revisit runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.queueUserMessage(worker.threadId, revisitRun);
  t3.threads.delegatedSettlements.delete(JSON.stringify([worker.threadId, worker.executionId]));
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  queuedTurnStarts(world, worker, revisitRun);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is withdrawn for a settled worker while another worker's launch stays reserved", async (c) => {
  // Arrange
  const { f, t3, input } = await prepared(c, parallelJoinFlow);
  const launch = secondLaunchHeld(t3);
  const started = await f.startRun(input);
  assert(started.ok);
  await launch.reached;
  const [first] = [...t3.threads.launches.values()].map((entry) => entry.reference);
  assert(first);
  await t3.threads.recordLaunchedThread(first.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(started.value.id)).ok);
  const rejectedKey = await rejected;
  launch.release();
  await expect.poll(() => t3.threads.launchCalls).toBe(2);
  t3.threads.endThreadRun(first.threadId, first.runId);

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(started.value.id);
  assert(run.ok);
  expect(run.value.intents.filter((intent) => intent.kind === "launch")).toMatchObject([
    { state: "acknowledged" },
    { state: "reserved" },
  ]);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-withdrawn", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is kept for an acknowledged revisit T3 Code does not show while earlier runs have no ordinals, and is sent once the revisit runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.answerDelegatedWait(worker.threadId, revisitRun, "pending", "queued");
  t3.threads.answerDelegatedWait(worker.threadId, "user-turn", "settled", "completed");
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown);
  const { latestRunId: _latestRunId, ...unnamed } = shown;
  t3.threads.executionObservations.set(worker.threadId, {
    ...unnamed,
    activeRunId: null,
    recentRuns: [
      { runId: worker.executionId, status: "completed" },
      { runId: "user-turn", status: "completed" },
    ],
  });
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  t3.threads.beginThreadRun(worker.threadId, revisitRun);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is kept for an acknowledged revisit T3 Code does not show behind an active user turn, and is sent once the revisit runs", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const revisitRun = await revisitAcknowledged(world, worker);
  t3.threads.beginThreadRun(worker.threadId, "user-turn");
  t3.threads.answerDelegatedWait(worker.threadId, revisitRun, "pending", "queued");
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  expect(t3.threads.threadStops).toStrictEqual([]);
  const waiting = await f.getRun(worker.runId);
  assert(waiting.ok);
  expect(archiveStopEvents(waiting.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
  ]);

  // Act
  t3.threads.endThreadRun(worker.threadId, "user-turn");
  t3.threads.beginThreadRun(worker.threadId, revisitRun);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([
    { threadId: worker.threadId, clientRequestId: rejectedKey },
  ]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-resent", executionId: revisitRun, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt rejected for expired authorization is withdrawn for a settled worker turn when the latest run is a user turn T3 Code does not list and whose wait answers unknown", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await t3.threads.recordLaunchedThread(worker.threadId);
  const rejected = expireAuthorizationAtStop(t3);
  assert((await f.archiveRun(worker.runId)).ok);
  const rejectedKey = await rejected;
  t3.threads.endThreadRun(worker.threadId, worker.executionId);
  const shown = t3.threads.executionObservations.get(worker.threadId);
  assert(shown);
  t3.threads.executionObservations.set(worker.threadId, {
    ...shown,
    activeRunId: null,
    latestRunId: "user-turn",
  });

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toStrictEqual([]);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(archiveStopEvents(run.value)).toStrictEqual([
    { kind: "worker-stop-deferred", executionId: null, causeId: rejectedKey },
    { kind: "worker-stop-withdrawn", executionId: null, causeId: rejectedKey },
  ]);
});

it("an Archive interrupt with an uncertain outcome is not sent again after reconnection", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  const stop = t3.threads.stopThread.bind(t3.threads);
  const lost = new Promise<void>((resolve) => {
    t3.threads.stopThread = async (target, payload) => {
      await stop(target, payload);
      t3.threads.stopThread = stop;
      t3.connection.available = false;
      resolve();
      t3.connection.requireConnection("The reply was lost.");
    };
  });
  assert((await f.archiveRun(worker.runId)).ok);
  await lost;

  // Act
  t3.connection.available = true;
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);

  // Assert
  expect(t3.threads.threadStops).toHaveLength(1);
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(run.value.events.filter((event) => event.kind.startsWith("worker-stop-"))).toStrictEqual(
    [],
  );
});

it("a send rejected for expired authorization after Archive is cancelled without its payload", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  t3.threads.beforeSend = async () => {
    delete t3.threads.beforeSend;
    assert((await f.archiveRun(worker.runId)).ok);
    t3.connection.authorized = false;
    t3.connection.requireConnection("The grant expired.");
  };
  await resultReported(world, worker);
  await resultReleasedToSameWorker(world, worker);
  assert((await f.reconcileRuns()).ok);

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);

  // Assert
  const run = await f.getRun(worker.runId);
  assert(run.ok);
  expect(run.value.lifecycle).toBe("archived");
  expect(run.value.intents.filter((intent) => intent.kind === "send")).toMatchObject([
    { state: "cancelled", payloadRetained: false },
  ]);
  expect(t3.threads.sends.size).toBe(0);
});

it("archiving cancels a pending Human occurrence and settles its attention", async (c) => {
  // Arrange
  const setup = await prepared(c, humanReviewFlow);
  const reported = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  const f = { ...setup, ...(await resultReleasedToHumanReview(setup.world, reported)) };

  // Act
  const result = await f.f.archiveRun(f.runId);

  // Assert
  assert(result.ok);
  expect(result.value.humanOccurrences[0]).toMatchObject({ state: "cancelled", context: null });
  expect(result.value.attention.filter((a) => !a.settledAt)).toStrictEqual([]);
});

it("an archived Run is left out of navigation and keeps its history", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const f = { ...setup, ...(await archived(setup.world, reported)) };

  // Act
  const navigation = await f.f.listRunNavigation();

  // Assert
  assert(navigation.ok);
  expect(navigation.value).toStrictEqual([]);
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.lifecycle).toBe("archived");
  expect(run.value.reports).toHaveLength(1);
  expect(run.value.events.map((event) => event.kind)).toContain("report-accepted");
});

it("explicit Run search finds archived history by title or exact number", async (c) => {
  // Arrange
  const { world, input, f } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  const { runId } = worker;
  const renamed = await f.renameRun(runId, { title: "Earlier navigation experiment" });
  assert(renamed.ok);
  const { number, title } = renamed.value;
  await archived(world, worker);

  // Act
  const byTitle = await f.searchArchivedRuns("NAVIGATION");
  const byNumber = await f.searchArchivedRuns(`#${number}`);
  const byPrefixed = await f.searchArchivedRuns(`easel-${number}`);

  // Assert
  const result = { ok: true, value: [expect.objectContaining({ id: runId, number, title })] };
  expect(byTitle).toStrictEqual(result);
  expect(byNumber).toStrictEqual(result);
  expect(byPrefixed).toStrictEqual(result);
  expect(await f.searchArchivedRuns("")).toStrictEqual({ ok: true, value: [] });
  expect(await f.searchArchivedRuns(`${number}0`)).toStrictEqual({ ok: true, value: [] });
});

it("AgentEasel launches nothing for an archived Run on later reconciliation", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const f = { ...setup, ...(await archived(setup.world, reported)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  expect(f.t3.threads.launches.size).toBe(1);
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.activations.map((a) => a.blockId)).toStrictEqual(["worker"]);
});

it("a finished report for an archived Run succeeds without changing the Run", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const f = { ...setup, ...(await archived(setup.world, reported)) };
  const before = await f.f.getRun(f.runId);

  // Act
  const result = await f.f.runtime.submit(workerFinal(f.blockId, "A later result."));

  // Assert
  expect(result).toMatchObject({ code: "RUN_ARCHIVED", next: expect.stringContaining("archived") });
  expect(await f.f.getRun(f.runId)).toStrictEqual(before);
});

it("a working report for an archived Run succeeds without changing the Run", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const f = { ...setup, ...(await archived(setup.world, reported)) };
  const before = await f.f.getRun(f.runId);

  // Act
  const result = await f.f.runtime.submit(workerWorking(f.blockId));

  // Assert
  expect(result.code).toBe("RUN_ARCHIVED");
  expect(await f.f.getRun(f.runId)).toStrictEqual(before);
});

it("AgentEasel MCP answers a report for an archived Run as a success that tells the worker to stop", async (c) => {
  // Arrange
  const { t3, mcp, world, input } = await preparedServer(c);
  await archived(world, await workerLaunched(world, input));
  const client = new Client({ name: "worker", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(mcp));
  c.onTestFinished(() => client.close());

  // Act
  const result = await client.callTool({
    name: "factory_update_block",
    arguments: { blockId: launchedBlockId(t3), to: "finished", exit: "done", message: "Done." },
  });

  // Assert
  expect(result.isError).toBe(false);
  expect(result.content).toMatchObject([
    {
      type: "text",
      text: expect.stringMatching(/RUN_ARCHIVED.*This Run is archived.*Stop work on this Block/),
    },
  ]);
});
