import type { ControlledT3Threads } from "./support/controlled-t3-threads.ts";
import { assert, expect, it } from "@effect/vitest";
import { changeReportSupportAtCapabilityRead } from "./support/controlled-t3-projects.ts";
import {
  blockLaunch,
  failNextThreadRead,
  pendingRevisits,
  clearStoredExecution,
  launchedBlockId,
  workerMessage,
} from "./support/run-worker.ts";
import {
  REVISIT_INSTRUCTION,
  allTurnsEnd,
  correctionReviewFlow,
  executionFailed,
  followUpReplyRunning,
  handoffFlow,
  humanReviewFlow,
  missingReport,
  nextSend,
  queuedContinuationFlow,
  replyTurnRunning,
  replyTurnObserved,
  workingReported,
  reportRecoveryCompleted,
  reportRecoveryLeftUnfinished,
  reportRecoveryRequested,
  resultHeld,
  resultReleasedToHumanReview,
  resultReleasedToSameWorker,
  resultReleasedToSecondWorker,
  resultReported,
  sentTurnBegins,
  turnBegins,
  workerAtWork,
  workerFinal,
  workerWorking,
  workingReportedIdle,
} from "./support/scenarios.ts";
import { prepared } from "./support/prepared-runner.ts";

it("a Flow with two entry Agents launches an independent top-level worker for each", async (c) => {
  // Arrange
  const f = await prepared(c);
  const editor = await f.f.createAgent({
    name: "Editor",
    prompt: "Edit the draft.",
    execution: { ...f.agent.execution, modelOptions: [{ id: "reasoning", value: "low" }] },
    exits: f.agent.exits,
  });
  assert(editor.ok);
  const review = f.flow.graph.blocks[0]!;
  const updated = await f.f.updateFlow(f.flow.id, {
    name: f.flow.name,
    expectedRevision: f.flow.revision,
    expectedProjectId: f.flow.projectId,
    workspace: f.flow.workspace,
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["worker", "editor"] },
      blocks: [
        { ...review, name: "Review" },
        {
          id: "editor",
          name: "Draft",
          kind: "agent",
          agentId: editor.value.id,
          position: { x: 240, y: 0 },
          hiddenExitIds: [],
          localExits: [],
        },
      ],
      connections: [],
    },
  });
  assert(updated.ok);
  const started = await f.f.startRun(f.input);
  assert(started.ok);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const result = await f.f.getRun(started.value.id);
  assert(result.ok);
  expect(result.value.number).toBe(1);
  expect(result.value.runCoordinator).toBeNull();
  expect(f.t3.threads.launches.size).toBe(2);
  const launches = [...f.t3.threads.launches.values()].map((launch) => launch.payload);
  expect(launches.map((launch) => launch.title)).toStrictEqual([
    "EASEL-1 Review · Improve search",
    "EASEL-1 Draft · Improve search",
  ]);
  expect(launches[0]!.message).toMatch(workerMessage("Follow repository instructions."));
  expect(launches[1]!.message).toMatch(workerMessage("Edit the draft."));
  expect(launches[0]!.modelSelection).toEqual({
    instanceId: "codex-main",
    model: "gpt-6.1-sol",
    options: { reasoning: "high" },
  });
  expect(launches[1]!.modelSelection).toEqual({
    instanceId: "codex-main",
    model: "gpt-6.1-sol",
    options: { reasoning: "low" },
  });
  expect(launches.every((launch) => launch.workspaceStrategy.type === "root")).toBe(true);
  expect(launches.every((launch) => launch.interactionMode === "default")).toBe(true);
  expect(result.value.blocks.map((block) => block.threadId)).toStrictEqual([
    "thread-1",
    "thread-2",
  ]);
});

it("two Blocks that share one Agent still launch separate workers", async (c) => {
  // Arrange
  const f = await prepared(c);
  const review = f.flow.graph.blocks[0]!;
  const updated = await f.f.updateFlow(f.flow.id, {
    name: f.flow.name,
    expectedRevision: f.flow.revision,
    expectedProjectId: f.flow.projectId,
    workspace: f.flow.workspace,
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["worker", "second"] },
      blocks: [
        { ...review, name: "Review" },
        { ...review, id: "second", name: "Second review", position: { x: 240, y: 0 } },
      ],
      connections: [],
    },
  });
  assert(updated.ok);
  const started = await f.f.startRun(f.input);
  assert(started.ok);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const result = await f.f.getRun(started.value.id);
  assert(result.ok);
  const launches = [...f.t3.threads.launches.values()].map((launch) => launch.payload);
  expect(launches.map((launch) => launch.title)).toStrictEqual([
    "EASEL-1 Review · Improve search",
    "EASEL-1 Second review · Improve search",
  ]);
  expect(launches[0]!.message).toMatch(workerMessage("Follow repository instructions."));
  expect(launches[1]!.message).toMatch(workerMessage("Follow repository instructions."));
  expect(launchedBlockId(f.t3, "Review")).not.toBe(launchedBlockId(f.t3, "Second review"));
  expect(launches[0]!.clientRequestId).not.toBe(launches[1]!.clientRequestId);
  expect(result.value.blocks.map((block) => block.threadId)).toStrictEqual([
    "thread-1",
    "thread-2",
  ]);
});

it("normal Start launches the entry worker with its own Agent settings and no Run conversation", async (c) => {
  // Arrange
  const f = await prepared(c, handoffFlow);

  const started = await f.f.startRun(f.input);
  assert(started.ok);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const result = await f.f.getRun(started.value.id);
  assert(result.ok);
  expect(result.value.runCoordinator).toBeNull();
  expect(result.value.number).toBe(1);
  expect(f.t3.threads.launches.size).toBe(1);
  const payload = [...f.t3.threads.launches.values()][0]!.payload;
  expect(payload.title).toBe("EASEL-1 Entry worker · Improve search");
  expect(payload.message).toMatch(workerMessage("Follow repository instructions."));
  expect(payload.modelSelection.model).toBe(f.agent.execution.modelId);
  expect(payload.modelSelection.instanceId).toBe(f.agent.execution.providerInstanceId);
});
it("a completed reporting worker releases downstream work without a Run conversation", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  const result = await f.f.reconcileRuns();

  // Assert
  assert(result.ok);
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.reports[0]?.completionEligibleAt).not.toBeNull();
  expect(run.value.activations.map((a) => a.blockId)).toStrictEqual(["worker", "parallel-block"]);
});
it("a downstream worker launch whose replay proof T3 Code cannot establish stays pending for AgentEasel to retry", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  setup.t3.contract.support.launchProofFails = true;
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  const result = await f.f.reconcileRuns();

  // Assert
  assert(result.ok);
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(
    run.value.intents
      .filter((intent) => intent.blockId === "parallel-block")
      .map((intent) => [intent.kind, intent.state, intent.problem]),
  ).toStrictEqual([
    [
      "launch",
      "pending",
      "T3 Code launch capabilities are unavailable. AgentEasel will retry this launch.",
    ],
  ]);
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a worker that fails after reporting cannot release downstream work", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork, { status: "failed" })) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.sends.size).toBe(0);
});
it("an accepted result stays held while T3 Code has not settled the worker's delegated work", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  f.t3.threads.answerDelegatedWait("thread-1", "execution-1", "pending", "running");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(run.value.blocks[0]?.state).toBe("working");
  expect(f.t3.threads.launches.size).toBe(1);
});

it("releasing one result clears wait errors on all its handoffs before dispatch", async (c) => {
  // Arrange
  const f = await prepared(c, queuedContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  f.t3.threads.delegatedSettlements.clear();
  await f.f.reconcileRuns();
  const held = await f.f.getRun(worker.runId);
  assert(held.ok);
  expect(held.value.intents.filter((i) => i.kind === "handoff")).toMatchObject([
    { problem: expect.any(String) },
    { problem: expect.any(String) },
  ]);

  const problems: (string | null)[] = [];
  f.t3.threads.beforeSend = async () => {
    const run = await f.f.getRun(worker.runId);
    assert(run.ok);
    problems.push(...run.value.intents.filter((i) => i.kind === "handoff").map((i) => i.problem));
  };

  // Act
  f.t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "settled", "completed");
  await f.f.reconcileRuns();

  // Assert
  expect(problems).toStrictEqual([null]);
});

it("a queued turn T3 Code cancels before it starts after the worker reported keeps the result releasing", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  const threads: ControlledT3Threads = f.t3.threads;
  threads.queuedRunCancelled("thread-1", "execution-queued", { startedAt: null });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
  expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toStrictEqual([]);
  expect(run.value.reports[0]?.completionEligibleAt).not.toBeNull();
  expect(run.value.activations.map((a) => a.blockId)).toStrictEqual(["worker", "parallel-block"]);
  expect(f.t3.threads.launches.size).toBe(2);
});
it("queued turns T3 Code cancels before they start stay in work history without a Problem once newer ones follow", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued", { startedAt: null });
  await f.f.reconcileRuns();
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued-later", { startedAt: null });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(
    run.value.executions
      .filter((e) => e.executionId.startsWith("execution-queued"))
      .map((e) => [e.executionId, e.engineStatus, e.problem]),
  ).toStrictEqual([
    ["execution-queued", "cancelled", null],
    ["execution-queued-later", "cancelled", null],
  ]);
  expect(run.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
  expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toStrictEqual([]);
  expect(f.t3.threads.launches.size).toBe(2);
});
it("a turn T3 Code cancels before it starts, before any finished report, keeps its Problem while a later turn runs", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await workingReportedIdle(setup.world, atWork)) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-cancelled", { startedAt: null });
  await f.f.reconcileRuns();
  turnBegins(f.world, f, "execution-next");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-cancelled")).toMatchObject({
    engineStatus: "cancelled",
    problem: "execution-failed",
  });
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    executionId: "execution-cancelled",
    settledAt: null,
  });
});
it("a turn T3 Code cancels before it starts, first seen beside a running later turn before any finished report, shows a Problem in work history", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await workingReportedIdle(setup.world, atWork)) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-cancelled", { startedAt: null });
  turnBegins(f.world, f, "execution-next");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-cancelled")).toMatchObject({
    engineStatus: "cancelled",
    problem: "execution-failed",
  });
});
it("a queued turn T3 Code cancels before it starts, first seen beside a running later turn after the worker reported, shows no Problem in work history", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-cancelled", { startedAt: null });
  turnBegins(f.world, f, "execution-next");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-cancelled")).toMatchObject({
    engineStatus: "cancelled",
    problem: null,
  });
  expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toStrictEqual([]);
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a turn T3 Code cancels before it starts, ahead of the reporting turn, keeps its Problem when the report-time read fails", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  setup.t3.threads.queuedRunCancelled("thread-1", "execution-cancelled", { startedAt: null });
  const reporting = turnBegins(setup.world, idle, "execution-reporting");
  failNextThreadRead(setup.t3);
  const f = { ...setup, ...(await resultReported(setup.world, reporting)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-cancelled")).toMatchObject({
    engineStatus: "cancelled",
    problem: "execution-failed",
  });
  expect(run.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
  expect(f.t3.threads.launches.size).toBe(2);
});
it("a queued turn T3 Code cancels before the reporting turn reports keeps its Problem and holds the result though it is newer", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const reporting = turnBegins(setup.world, idle, "execution-reporting");
  setup.t3.threads.queuedRunCancelled("thread-1", "execution-cancelled", { startedAt: null });
  const f = { ...setup, ...(await resultReported(setup.world, reporting)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-cancelled")).toMatchObject({
    engineStatus: "cancelled",
    problem: "execution-failed",
  });
  expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "execution-failed" });
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a turn queued after the report and cancelled before it starts releases the result when the report-time read failed", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  failNextThreadRead(setup.t3);
  const f = { ...setup, ...(await resultHeld(setup.world, atWork)) };
  f.t3.threads.queueUserMessage("thread-1", "execution-queued");
  await f.f.reconcileRuns();
  f.t3.threads.endThreadRun("thread-1", "execution-1");
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued", { startedAt: null });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-queued")).toMatchObject({
    engineStatus: "cancelled",
    problem: null,
  });
  expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toStrictEqual([]);
  expect(run.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
  expect(f.t3.threads.launches.size).toBe(2);
});
it("a turn T3 Code cancels before the report, first seen as the latest after a failed report-time read, holds the result", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const reporting = turnBegins(setup.world, idle, "execution-reporting");
  setup.t3.threads.queuedRunCancelled("thread-1", "execution-cancelled", { startedAt: null });
  failNextThreadRead(setup.t3);
  const f = { ...setup, ...(await resultReported(setup.world, reporting)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    executionId: "execution-cancelled",
    settledAt: null,
  });
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a turn queued and cancelled before it starts after a recovered read showed the reporting turn latest releases the result", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  failNextThreadRead(setup.t3);
  const f = { ...setup, ...(await resultHeld(setup.world, atWork)) };
  await f.f.reconcileRuns();
  f.t3.threads.endThreadRun("thread-1", "execution-1");
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued", { startedAt: null });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === "execution-queued")).toMatchObject({
    engineStatus: "cancelled",
    problem: null,
  });
  expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toStrictEqual([]);
  expect(run.value.blocks[0]).toMatchObject({ state: "finished", problem: null });
  expect(f.t3.threads.launches.size).toBe(2);
});
it("a queued turn T3 Code cancels after it started, after the worker reported, holds the result with a Problem", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued", {
    startedAt: "2026-11-17T08:00:00.000Z",
  });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "execution-failed" });
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a cancelled queued turn without start evidence, after the worker reported, holds the result with a Problem", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued", {});

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "execution-failed" });
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a reporting turn that fails still holds the result when a later queued turn never started", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork, { status: "failed" })) };
  f.t3.threads.queuedRunCancelled("thread-1", "execution-queued", { startedAt: null });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    executionId: "execution-1",
    settledAt: null,
  });
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a worker rolled back after reporting shows a Problem and holds its prior result", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork, { status: "rolled_back" })) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "execution-failed" });
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    executionId: "execution-1",
    settledAt: null,
  });
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.sends.size).toBe(0);
  expect(run.value.lifecycle).toBe("active");
});
it("an accepted result stays held while the worker thread has a pending native request", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  const thread = f.t3.threads.executionObservations.get("thread-1")!;
  f.t3.threads.executionObservations.set("thread-1", { ...thread, pendingRequestCount: 1 });

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("an accepted result stays held while the worker thread still has an active run", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultHeld(setup.world, atWork)) };
  f.t3.threads.answerDelegatedWait("thread-1", "execution-1", "settled", "completed");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.reports[0]?.completionEligibleAt).toBeNull();
  expect(f.t3.threads.launches.size).toBe(1);
});
it("a worker waiting on unsettled background work stays working without a missing-report Problem", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };
  allTurnsEnd(f.world, worker);
  f.t3.threads.answerDelegatedWait("thread-1", "execution-1", "pending", "completed");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ state: "working", problem: null });
  expect(run.value.attention.filter((a) => !a.settledAt)).toStrictEqual([]);
});
it("a worker idle after reporting working shows its message without a missing-report Problem", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };
  await workingReported(f.world, worker);
  allTurnsEnd(f.world, worker);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({
    state: "working",
    engineStatus: "completed",
    problem: null,
    workingMessage: "Opened PR #42; waiting for its CI checks.",
  });
  expect(run.value.attention.filter((a) => !a.settledAt)).toStrictEqual([]);
});
it("a reportless turn resumed by a notification shows a missing report once T3 Code settles the thread", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };
  allTurnsEnd(f.world, worker);
  f.t3.threads.answerDelegatedWait("thread-1", "execution-1", "pending", "completed");
  assert((await f.f.reconcileRuns()).ok);
  turnBegins(f.world, worker, "notification-execution");
  allTurnsEnd(f.world, worker);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "missing-report" });
  expect(
    run.value.attention.filter((a) => a.kind === "missing-report" && !a.settledAt),
  ).toMatchObject([{ executionId: "notification-execution" }]);
});
it("a failed worker run shows an execution-failed Problem that settles when a later run of the thread completes", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const worker = await executionFailed(setup.world, atWork);
  const f = { ...setup, ...worker };
  turnBegins(f.world, worker, "retry-execution");
  allTurnsEnd(f.world, worker);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    executionId: "execution-1",
    settledAt: expect.any(String),
    settlementReason: "completed",
  });
});
it("a failed worker run's Problem settles when the Block reports", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };
  allTurnsEnd(f.world, worker, "interrupted");
  assert((await f.f.reconcileRuns()).ok);

  // Act
  const result = await f.f.runtime.submit(workerWorking(f.blockId));

  // Assert
  expect(result.code).toBe("ACCEPTED");
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    settledAt: expect.any(String),
    settlementReason: "report-accepted",
  });
  expect(run.value.blocks[0]).toMatchObject({ state: "working", problem: null });
});
it("an execution failure settled by a report is not raised again while that run is still the thread's latest", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const worker = await executionFailed(setup.world, atWork);
  const f = { ...setup, ...worker };
  await workingReported(f.world, worker);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.attention.filter((a) => a.kind === "execution-failed")).toMatchObject([
    { executionId: "execution-1", settlementReason: "report-accepted" },
  ]);
  expect(run.value.blocks[0]).toMatchObject({ state: "working", problem: null });
});
it("a new failed run after a settled execution failure shows a new Problem", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const worker = await executionFailed(setup.world, atWork);
  const f = { ...setup, ...worker };
  await workingReported(f.world, worker);
  turnBegins(f.world, worker, "retry-execution");
  allTurnsEnd(f.world, worker, "failed");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(
    run.value.attention.filter((a) => a.kind === "execution-failed" && !a.settledAt),
  ).toMatchObject([{ executionId: "retry-execution" }]);
  expect(run.value.blocks[0]).toMatchObject({ state: "error", problem: "execution-failed" });
});
it("repeating the current working report after a failed run settles the execution failure", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const worker = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...worker };
  await workingReported(f.world, worker);
  allTurnsEnd(f.world, worker, "failed");
  assert((await f.f.reconcileRuns()).ok);

  // Act
  const result = await f.f.runtime.submit(workerWorking(f.blockId));

  // Assert
  expect(result.code).toBe("ACCEPTED");
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.attention.find((a) => a.kind === "execution-failed")).toMatchObject({
    settledAt: expect.any(String),
    settlementReason: "report-accepted",
  });
  expect(run.value.blocks[0]).toMatchObject({
    state: "working",
    problem: null,
    workingMessage: "Opened PR #42; waiting for its CI checks.",
  });
});
it("missing-report recovery targets the original worker and retains its activation", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await missingReport(setup.world, atWork)) };

  // Act
  const result = await f.f.requestReport(f.runId, { blockId: f.missing.blockId });

  // Assert
  assert(result.ok, JSON.stringify(result));
  expect([...f.t3.threads.sends.values()][0]?.payload.threadId).toBe("thread-1");
  expect([...f.t3.threads.sends.values()][0]?.payload.message).toContain(
    `Factory Block id: ${f.blockId}.`,
  );
  expect(
    result.value.executions.find(
      (e) => e.executionId === [...f.t3.threads.sends.values()][0]?.reference.runId,
    )?.activationId,
  ).toBe(result.value.activations[0]?.id);
  expect(f.t3.threads.launches.size).toBe(1);
});
it("Request report on a worker idle in working queues an assessment turn on its thread", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await workingReportedIdle(setup.world, atWork)) };

  // Act
  const result = await f.f.requestReport(f.runId, { blockId: "worker" });

  // Assert
  assert(result.ok, JSON.stringify(result));
  const sent = [...f.t3.threads.sends.values()];
  expect(sent).toHaveLength(1);
  expect(sent[0]?.payload.threadId).toBe("thread-1");
  expect(sent[0]?.payload.message).toContain(`Factory Block id: ${f.blockId}.`);
  expect(sent[0]?.payload.message).toContain(
    "AgentEasel Request report: assess the existing work without repeating the task.",
  );
  expect(result.value.recoveries).toMatchObject([
    { blockId: "worker", attentionId: null, sourceExecutionId: "execution-1" },
  ]);
  expect(f.t3.threads.launches.size).toBe(1);
});
it("Request report sends its assessment turn when T3 Code drops report support after its dispatch pass's snapshot", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await workingReportedIdle(setup.world, atWork)) };
  changeReportSupportAtCapabilityRead(f.t3, () => f.f.recheckConnection(), false);

  // Act
  const result = await f.f.requestReport(f.runId, { blockId: "worker" });

  // Assert
  assert(result.ok, JSON.stringify(result));
  expect([...f.t3.threads.sends.values()].map((send) => send.payload.threadId)).toStrictEqual([
    "thread-1",
  ]);
});
it("Request report leaves its assessment turn unsent as uncertain when T3 Code's send replay proof cannot be established", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await workingReportedIdle(setup.world, atWork)) };
  f.t3.contract.support.sendProofFails = true;

  // Act
  const result = await f.f.requestReport(f.runId, { blockId: "worker" });

  // Assert
  assert(result.ok, JSON.stringify(result));
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(
    run.value.intents
      .filter((intent) => intent.kind === "send")
      .map((intent) => [intent.state, intent.problem]),
  ).toStrictEqual([
    [
      "pending",
      "Operation response is uncertain. Only supported same-key reconciliation may recover it.",
    ],
  ]);
  expect(f.t3.threads.sends.size).toBe(0);
});
it("Request report on a later visit asks for an assessment without the Revisit instruction", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const released = await resultReleasedToSameWorker(setup.world, reported);
  const f = {
    ...setup,
    ...(await workingReportedIdle(setup.world, sentTurnBegins(setup.world, released))),
  };

  // Act
  const result = await f.f.requestReport(f.runId, { blockId: "worker" });

  // Assert
  assert(result.ok, JSON.stringify(result));
  const request = [...f.t3.threads.sends.values()].at(-1)?.payload.message;
  expect(f.t3.threads.sends.size).toBe(2);
  expect(request).toContain("AgentEasel Request report: assess the existing work");
  expect(request).not.toContain("Revisit instruction");
  expect(request).not.toContain(REVISIT_INSTRUCTION);
});
it("a revisit reuses the direct worker with distinct activation ownership", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const f = { ...setup, ...(await resultReleasedToSameWorker(setup.world, reported)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.activations).toHaveLength(2);
  expect(run.value.threadBindings.map((b) => b.threadId)).toStrictEqual(["thread-1"]);
  expect([...f.t3.threads.sends.values()][0]?.payload.threadId).toBe("thread-1");
  expect(
    run.value.executions.find(
      (e) => e.executionId === [...f.t3.threads.sends.values()][0]?.reference.runId,
    )?.activationId,
  ).toBe(run.value.activations[1]?.id);
  expect(f.t3.threads.launches.size).toBe(1);
});

it("a Run accepts a worker result during an authorization outage and resumes its handoff after reauthorization", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  t3.connection.authorized = false;
  const connection = await f.recheckConnection();
  assert(connection.ok && connection.value.state === "authorization-required");
  const approval = await f.authorizeConnection();
  assert(approval.ok && approval.value.authorizationPending);

  await resultReported(world, worker, { message: "Ready for review." });
  assert((await f.reconcileRuns()).ok);
  const held = await f.getRun(worker.runId);
  assert(held.ok);
  expect(held.value.reports).toMatchObject([{ status: "finished", completionEligibleAt: null }]);
  expect(t3.threads.sends.size).toBe(0);

  // Act
  t3.connection.approve("replacement-grant");
  await resultReleasedToSameWorker(world, worker);
  assert((await f.reconcileRuns()).ok);

  // Assert
  const resumed = await f.getRun(worker.runId);
  assert(resumed.ok);
  expect(resumed.value.reports).toMatchObject([
    { status: "finished", completionEligibleAt: expect.any(String) },
  ]);
  expect(resumed.value.intents.filter((intent) => intent.kind === "send")).toMatchObject([
    { state: "acknowledged" },
  ]);
  expect([...t3.threads.sends.values()].map(({ payload }) => payload.threadId)).toStrictEqual([
    worker.threadId,
  ]);
  expect(t3.threads.launchCalls).toBe(1);
});

it("a held handoff survives restart during an authorization outage and reaches the next worker after sign-in", async (c) => {
  // Arrange
  const { h, f, t3, world, input } = await prepared(c, handoffFlow);
  const worker = await workerAtWork(world, input);
  await resultHeld(world, worker, { message: "Ready for review." });
  t3.connection.authorized = false;
  allTurnsEnd(world, worker);
  assert((await f.reconcileRuns()).ok);
  await f.close();

  const restored = await h.open({ t3, connectionRetryMs: 60_000 });
  c.onTestFinished(() => restored.close());
  const held = await restored.getRun(worker.runId);
  assert(held.ok);
  expect(held.value.reports).toMatchObject([{ status: "finished", completionEligibleAt: null }]);
  expect(t3.threads.launchCalls).toBe(1);

  // Act
  const approval = await restored.authorizeConnection();
  assert(approval.ok && approval.value.authorizationPending);
  t3.connection.approve("replacement-grant");
  const next = await resultReleasedToSecondWorker({ ...world, factory: restored }, worker);
  const settlement = await restored.settleRun(worker.runId, {});

  // Assert
  assert(settlement.ok);
  expect(settlement.value.outcome).toBe("confirmation-required");
  expect(next.runId).toBe(worker.runId);
  expect(settlement.value.run.reports).toMatchObject([
    { status: "finished", completionEligibleAt: expect.any(String) },
  ]);
  expect(settlement.value.run.blocks.map(({ threadId }) => threadId)).toStrictEqual([
    worker.threadId,
    next.threadId,
  ]);
  expect(t3.threads.launchCalls).toBe(2);
});

it("a revisit rejected for expired authorization is sent with the same request key after reauthorization", async (c) => {
  // Arrange
  const { f, t3, world, input } = await prepared(c, { revisit: true });
  const worker = await workerAtWork(world, input);
  let rejectedKey: string | undefined;
  t3.threads.beforeSend = async ({ clientRequestId }) => {
    delete t3.threads.beforeSend;
    rejectedKey = clientRequestId;
    t3.connection.authorized = false;
    t3.connection.requireConnection("The grant expired.");
  };
  await resultReported(world, worker);
  await resultReleasedToSameWorker(world, worker);
  assert((await f.reconcileRuns()).ok);
  const held = await f.getRun(worker.runId);
  assert(held.ok);
  expect(held.value.intents.filter((intent) => intent.kind === "send")).toMatchObject([
    { state: "pending" },
  ]);

  // Act
  t3.connection.approve("replacement-grant");
  assert((await f.reconcileRuns()).ok);
  assert((await f.reconcileRuns()).ok);
  // Assert
  const resumed = await f.getRun(worker.runId);
  assert(resumed.ok);
  expect(resumed.value.intents.filter((intent) => intent.kind === "send")).toMatchObject([
    { state: "acknowledged" },
  ]);
  expect([...t3.threads.sends.keys()]).toStrictEqual([rejectedKey]);
});

it("a prepared revisit is not sent while its worker thread has started another run", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  setup.t3.contract.support.send = false;
  const worker = await resultReleasedToSameWorker(setup.world, reported);
  setup.t3.contract.support.send = true;
  const f = { ...setup, ...worker };
  turnBegins(f.world, worker, "reply-execution");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.intents.find((intent) => intent.kind === "send")?.state).toBe("pending");
  expect(f.t3.threads.sends.size).toBe(0);
});
it("a pending revisit shows a recipient wait error and recovers when the thread settles", async (c) => {
  // Arrange
  const f = await prepared(c, { revisit: true });
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  f.t3.contract.support.send = false;
  await resultReleasedToSameWorker(f.world, worker);
  f.t3.contract.support.send = true;

  // Act
  f.t3.threads.delegatedSettlements.clear();
  await f.f.reconcileRuns();

  // Assert
  const held = await f.f.getRun(worker.runId);
  assert(held.ok);
  expect(held.value.intents.find((i) => i.kind === "send")).toMatchObject({
    state: "pending",
    problem: "Controlled delegated settlement has not been supplied.",
  });
  expect(f.t3.threads.sends.size).toBe(0);

  f.t3.threads.answerDelegatedWait(worker.threadId, worker.executionId, "settled", "completed");
  await f.f.reconcileRuns();
  const sent = await f.f.getRun(worker.runId);
  assert(sent.ok);
  expect(sent.value.intents.find((i) => i.kind === "send")).toMatchObject({
    state: "acknowledged",
    problem: null,
  });
  expect(f.t3.threads.sends.size).toBe(1);
});

it("startup retries persisted revisits independently when one target cannot be read", async (c) => {
  // Arrange
  const { h, t3, first, second } = await pendingRevisits(c);

  // Act
  const reopened = await h.open({ t3 });

  // Assert
  c.onTestFinished(() => reopened.close());
  const stalled = await reopened.getRun(first.runId);
  assert(stalled.ok);
  expect(stalled.value.intents.find((intent) => intent.kind === "send")?.state).toBe("pending");
  expect([...t3.threads.sends.values()].map((send) => send.payload.threadId)).toStrictEqual([
    second.threadId,
  ]);
});
it("the next reconciliation sends a pending revisit once its target can be read again", async (c) => {
  // Arrange
  const { h, t3, first, second, restore } = await pendingRevisits(c);
  const reopened = await h.open({ t3 });
  c.onTestFinished(() => reopened.close());
  restore();

  // Act
  const reconciled = await reopened.reconcileRuns();

  // Assert
  assert(reconciled.ok);
  expect([...t3.threads.sends.values()].map((send) => send.payload.threadId)).toStrictEqual([
    second.threadId,
    first.threadId,
  ]);
});
it("restart preserves the worker binding without replaying accepted work", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const f = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  await f.f.close();

  // Act
  const reopened = await f.h.open({ t3: f.t3 });

  // Assert
  const run = await reopened.getRun(f.runId);
  assert(run.ok);
  expect(run.value.threadBindings.map((b) => b.role)).toStrictEqual(["worker"]);
  expect(run.value.executions[0]?.activationId).toBe(run.value.activations[0]?.id);
  expect(f.t3.threads.launches.size).toBe(1);
  expect(f.t3.threads.sends.size).toBe(0);
});
it("after a lost acknowledgement and a restart, recovery resends the identical revisit with its Revisit instruction", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const attempts: unknown[] = [];
  setup.t3.threads.beforeSend = async (payload) => void attempts.push(payload);
  setup.t3.threads.loseSendReply = true;
  const f = { ...setup, ...(await resultReleasedToSameWorker(setup.world, reported)) };
  await f.f.close();
  f.t3.threads.loseSendReply = false;
  const reopened = await f.h.open({ t3: f.t3 });
  c.onTestFinished(() => reopened.close());

  // Act
  const reconciled = await reopened.reconcileRuns();

  // Assert
  assert(reconciled.ok);
  const run = await reopened.getRun(f.runId);
  assert(run.ok);
  expect(run.value.intents.filter((intent) => intent.kind === "send")).toMatchObject([
    { state: "acknowledged" },
  ]);
  expect(attempts.length).toBeGreaterThan(1);
  expect(attempts.at(-1)).toStrictEqual(attempts[0]);
  expect([...f.t3.threads.sends.values()].map((send) => send.payload.message)).toStrictEqual([
    expect.stringContaining(`\n${REVISIT_INSTRUCTION}\n\nIncoming message:\n`),
  ]);
});
it("a worker resumed by the user's reply finishes the same activation without another working report", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const f = { ...setup, ...(await replyTurnRunning(setup.world, idle)) };

  // Act
  const result = await f.f.runtime.submit(workerFinal(f.blockId));

  // Assert
  expect(result.code).toBe("ACCEPTED");
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.activations).toHaveLength(1);
  expect(run.value.reports).toMatchObject([
    { status: "finished", activationId: run.value.activations[0]?.id },
  ]);
});
it("a later user reply can finish the activation after a reportless reply and backend restart", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const replying = await replyTurnRunning(setup.world, idle);
  const f = { ...setup, ...(await followUpReplyRunning(setup.world, replying)) };
  await f.f.close();
  const factory = await f.h.open({ t3: f.t3 });

  // Act
  const result = await factory.runtime.submit(workerFinal(f.blockId));

  // Assert
  expect(result.code).toBe("ACCEPTED");
  const run = await factory.getRun(f.runId);
  assert(run.ok);
  expect(run.value.activations).toHaveLength(1);
  expect(run.value.reports).toMatchObject([{ activationId: run.value.activations[0]?.id }]);
  expect(
    run.value.attention.filter((a) => a.kind === "missing-report" && !a.settledAt),
  ).toStrictEqual([]);
});
it("reply turns without reports keep the Block working with its message and no Problem or Needs input", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const worker = await replyTurnObserved(setup.world, idle);
  const f = { ...setup, ...worker };
  allTurnsEnd(f.world, worker);

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({
    state: "working",
    engineStatus: "completed",
    problem: null,
    workingMessage: "Opened PR #42; waiting for its CI checks.",
  });
  expect(run.value.attention.filter((a) => !a.settledAt)).toStrictEqual([]);
  expect(run.value.reports).toStrictEqual([]);
});

it("completed direct worker recovery settles the original missing report only after source release", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const missing = await missingReport(setup.world, atWork);
  const recovering = await reportRecoveryRequested(setup.world, missing);
  const f = { ...setup, ...(await reportRecoveryCompleted(setup.world, recovering)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.recoveries[0]?.settledAt).not.toBeNull();
  expect(run.value.recoveries[0]?.executionId).toBe(f.executionId);
  expect(run.value.reports[0]?.completionEligibleAt).not.toBeNull();
});

it("Request report on a worker idle in working settles once the assessment turn's result is released", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const recovering = await reportRecoveryRequested(setup.world, idle);
  const f = { ...setup, ...(await reportRecoveryCompleted(setup.world, recovering)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.recoveries).toMatchObject([
    { attentionId: null, executionId: f.executionId, settledAt: expect.any(String) },
  ]);
});

it("a Request report turn that finds unfinished work keeps the Block working and its recovery open", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const missing = await missingReport(setup.world, atWork);
  const recovering = await reportRecoveryRequested(setup.world, missing);
  const f = { ...setup, ...(await reportRecoveryLeftUnfinished(setup.world, recovering)) };

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.recoveries).toMatchObject([{ executionId: f.executionId, settledAt: null }]);
  expect(run.value.reports).toStrictEqual([]);
  expect(run.value.blocks[0]).toMatchObject({ state: "working", problem: null });
  expect(run.value.attention.filter((a) => !a.settledAt)).toStrictEqual([]);
});

it("a Human answer releases its outgoing handoff without waiting for worker evidence", async (c) => {
  // Arrange
  const setup = await prepared(c, humanReviewFlow);
  const reported = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  const f = { ...setup, ...(await resultReleasedToHumanReview(setup.world, reported)) };

  // Act
  const result = await f.f.answerHumanOccurrence(f.occurrence.id, { exitId: "approve" });

  // Assert
  assert(result.ok);
  expect(result.value.humanOccurrences[0]?.state).toBe("answered");
  const handoff = result.value.intents.find((i) => i.occurrenceId === f.occurrence.id);
  expect(handoff).toMatchObject({ blockId: "parallel-block", sourceBlockId: "review" });
  expect(result.value.events).toContainEqual(
    expect.objectContaining({ kind: "handoff-created", causeId: handoff?.id }),
  );
});

it("a Human answer requesting changes revisits the worker with its Revisit instruction before the person's message", async (c) => {
  // Arrange
  const setup = await prepared(c, correctionReviewFlow);
  const reported = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  const f = { ...setup, ...(await resultReleasedToHumanReview(setup.world, reported)) };
  const revisitSent = nextSend(f.world);

  // Act
  const result = await f.f.answerHumanOccurrence(f.occurrence.id, {
    exitId: "request-changes",
    message: "Handle the empty query.",
  });

  // Assert
  assert(result.ok);
  const revisit = await revisitSent;
  expect(revisit.threadId).toBe(f.threadId);
  expect(revisit.message).toContain("\n\nRevisit instruction for this later visit of your Block. ");
  expect(revisit.message).toMatch(
    /\nVerify the fixes and the newly affected scope\.\n\nIncoming message:\nHandle the empty query\.$/,
  );
});
it("competing Human answers settle the occurrence once and the other answer is refused as a conflict", async (c) => {
  // Arrange
  const setup = await prepared(c, humanReviewFlow);
  const reported = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  const f = { ...setup, ...(await resultReleasedToHumanReview(setup.world, reported)) };

  // Act
  const results = await Promise.all([
    f.f.answerHumanOccurrence(f.occurrence.id, { exitId: "approve" }),
    f.f.answerHumanOccurrence(f.occurrence.id, {
      exitId: "request-changes",
      message: "Split the migration.",
    }),
  ]);

  // Assert
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(results.filter((result) => !result.ok)).toMatchObject([
    {
      error: {
        code: "conflict",
        message: "This occurrence has already been settled with a different answer or reason.",
      },
    },
  ]);
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.humanOccurrences).toMatchObject([{ state: "answered" }]);
  expect(run.value.events.filter((event) => event.kind === "human-answered")).toHaveLength(1);
});

it("a Request changes answer without a message is rejected and the review stays pending", async (c) => {
  // Arrange
  const setup = await prepared(c, humanReviewFlow);
  const reported = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  const f = { ...setup, ...(await resultReleasedToHumanReview(setup.world, reported)) };

  // Act
  const result = await f.f.answerHumanOccurrence(f.occurrence.id, { exitId: "request-changes" });

  // Assert
  assert(!result.ok);
  expect(result.error).toMatchObject({
    code: "validation",
    message: "Request changes requires a message.",
  });
  const run = await f.f.getRun(f.runId);
  assert(run.ok);
  expect(run.value.humanOccurrences).toMatchObject([{ state: "pending", exitId: null }]);
});

it("a Human answer naming an exit other than Approve or Request changes is rejected", async (c) => {
  // Arrange
  const setup = await prepared(c, humanReviewFlow);
  const reported = await resultReported(setup.world, await workerAtWork(setup.world, setup.input));
  const f = { ...setup, ...(await resultReleasedToHumanReview(setup.world, reported)) };

  // Act
  const result = await f.f.answerHumanOccurrence(f.occurrence.id, { exitId: "done" });

  // Assert
  assert(!result.ok);
  expect(result.error.message).toBe("Choose Approve or Request changes.");
});

it("a held worker handoff launches exactly one next worker after a backend restart", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  await f.f.close();

  // Act
  const reopened = await f.h.open({ t3: f.t3 });

  // Assert
  const run = await reopened.getRun(f.runId);
  assert(run.ok);
  expect(run.value.activations.map((a) => a.blockId)).toStrictEqual(["worker", "parallel-block"]);
  expect(run.value.intents).toContainEqual(
    expect.objectContaining({
      blockId: "parallel-block",
      kind: "launch",
      state: "acknowledged",
    }),
  );
  expect(f.t3.threads.launches.size).toBe(2);
});

it("after its Agent is saved without a model, a Run's held handoff launches the next worker on restart with the model it captured", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  const cleared = await f.f.updateAgent(f.agent.id, {
    name: f.agent.name,
    prompt: f.agent.prompt,
    execution: null,
    exits: f.agent.exits,
    expectedRevision: f.agent.revision,
    expectedProjectId: f.agent.projectId,
    projectOverrides: [],
  });
  assert(cleared.ok);
  await f.f.close();

  // Act
  const reopened = await f.h.open({ t3: f.t3 });

  // Assert
  expect(blockLaunch(f.t3, "Parallel work")?.payload.modelSelection).toStrictEqual({
    instanceId: f.agent.execution.providerInstanceId,
    model: f.agent.execution.modelId,
    options: { reasoning: "high" },
  });
  const run = await reopened.getRun(f.runId);
  assert(run.ok);
  expect(run.value.definitions.agents).toStrictEqual([
    expect.objectContaining({ revision: f.agent.revision, execution: f.agent.execution }),
  ]);
});

it("a Run whose captured Agent revision lost its model refuses to recover after a restart and launches no worker", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const f = { ...setup, ...(await resultReported(setup.world, atWork)) };
  await f.f.close();
  clearStoredExecution(f.h.databasePath, f.agent.id);

  // Act
  const reopening = f.h.open({ t3: f.t3 });

  // Assert
  await expect(reopening).rejects.toThrow(
    `Run ${f.runId} captured an Agent revision without a model`,
  );
  expect(blockLaunch(f.t3, "Parallel work")).toBeUndefined();
  expect(f.t3.threads.launches.size).toBe(1);
});
