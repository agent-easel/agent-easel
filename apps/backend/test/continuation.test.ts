import { DatabaseSync } from "node:sqlite";
import { assert, expect, it } from "@effect/vitest";
import { prepared } from "./support/prepared-runner.ts";
import { expectBlockInputs, factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { promptAnswered, promptOn, promptSent, responseForwarded } from "./support/continuation.ts";
import {
  REVISIT_INSTRUCTION,
  agentBlock,
  allTurnsEnd,
  chainedContinuationFlow,
  connection,
  continuationEndingFlow,
  continuationFlow,
  continuationLoopFlow,
  continuationStep,
  finishedReport,
  flowInput,
  humanContinuationFlow,
  instructedContinuationFlow,
  observeFor,
  queuedContinuationFlow,
  report,
  resultReleasedToHumanReview,
  revisitBesideContinuationFlow,
  resultReported,
  sentTurnBegins,
  turnBegins,
  workerAtWork,
  workerHandle,
} from "./support/scenarios.ts";

const blockState = (run: { blocks: readonly { blockId: string; state: string }[] }, id: string) =>
  run.blocks.find((block) => block.blockId === id)?.state;

function failNextThreadRead(
  threads: { readExecution: (...args: [never, string]) => Promise<unknown> },
  threadId: string,
) {
  const read = threads.readExecution.bind(threads);
  let missedOnce = false;
  threads.readExecution = (target, id) => {
    if (!missedOnce && id === threadId) {
      missedOnce = true;
      return Promise.reject(Error("Temporary observation failure"));
    }
    return read(target, id);
  };
}

function capturedContinuationThread(
  databasePath: string,
  runId: string,
  threadId: string | null | undefined,
) {
  if (threadId === undefined) return;
  using storage = new DatabaseSync(databasePath);
  const updated = storage
    .prepare(`UPDATE operation_intents
      SET result_json=json_set(result_json,'$.threadId',?)
      WHERE run_id=? AND block_id='spec' AND kind='send'`)
    .run(threadId, runId);
  assert(updated.changes === 1);
}

it("a Continuation without a prompt is a readiness issue", async (c) => {
  // Arrange
  const f = await prepared(c);
  const draft = await f.f.createFlow({ name: "Unwritten prompt" });
  assert(draft.ok);

  // Act
  const saved = await f.f.updateFlow(draft.value.id, {
    name: draft.value.name,
    expectedRevision: draft.value.revision,
    expectedProjectId: draft.value.projectId,
    graph: {
      flowInput: flowInput("worker"),
      blocks: [agentBlock("worker", "Worker", f.agent.id), continuationStep("spec", "Spec", "  ")],
      connections: [connection("worker", "done", "spec")],
    },
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.graph.blocks[1]).toMatchObject({ kind: "continuation", prompt: "" });
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["continuation_prompt_required", "graph.blocks.1.prompt"],
  ]);
});

it("a Continuation cannot receive the Flow input", async (c) => {
  // Arrange
  const f = await prepared(c);
  const draft = await f.f.createFlow({ name: "Continuation first" });
  assert(draft.ok);

  // Act
  const saved = await f.f.updateFlow(draft.value.id, {
    name: draft.value.name,
    expectedRevision: draft.value.revision,
    expectedProjectId: draft.value.projectId,
    graph: {
      flowInput: flowInput("spec"),
      blocks: [continuationStep("spec", "Spec", "Write the spec.")],
      connections: [],
    },
  });

  // Assert
  assert(!saved.ok);
  expect(saved.error.issues?.map((issue) => issue.path)).toStrictEqual([
    "graph.flowInput.targetBlockIds.0",
  ]);
});

it("the first message reaching a Continuation queues its prompt once on the source worker's thread under the Continuation's own Block id", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);

  // Act
  const run = await observeFor(
    "observe the prompt",
    f.world,
    worker.runId,
    (detail) => blockState(detail, "spec") === "sent",
  );

  // Assert
  expect([...f.t3.threads.sends.values()].map((send) => send.payload.threadId)).toStrictEqual([
    worker.threadId,
  ]);
  const prompt = promptOn(f.world, worker);
  expect(prompt.blockId).not.toBe(worker.blockId);
  expect(prompt.message).toContain("Write the spec from what we agreed.");
  expect(f.t3.threads.launches.size).toBe(1);
  expect(run.continuationVisits).toMatchObject([
    { blockId: "spec", kind: "prompt", sourceBlockId: "worker", state: "sent" },
  ]);
});

it("a Continuation's response is forwarded on its output once its thread finishes, and the source worker keeps its own result", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  await promptAnswered(f.world, worker, prompt);

  // Act
  const run = await observeFor("observe the forwarded response", f.world, worker.runId, (detail) =>
    detail.blocks.some((block) => block.blockId === "follow-up" && block.threadId),
  );

  // Assert
  expect(blockState(run, "spec")).toBe("pass-through");
  expect(run.activations.map((activation) => activation.blockId)).toStrictEqual([
    "worker",
    "spec",
    "follow-up",
  ]);
  expect(run.reports.map((entry) => [entry.blockId, entry.resultMessage])).toStrictEqual([
    ["worker", "Implemented the requested result."],
    ["spec", "Spec written: docs/spec.md."],
  ]);
  expect(f.t3.threads.launches.size).toBe(2);
});

it("a message reaching a Continuation after its response passes through unchanged without another prompt", async (c) => {
  // Arrange
  const f = await prepared(c, continuationLoopFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  const forwarded = await responseForwarded(f.world, worker, prompt);
  const launched = await observeFor("observe Follow-up", f.world, worker.runId, (detail) =>
    detail.blocks.some((block) => block.blockId === "follow-up" && block.threadId),
  );
  const followUp = workerHandle(f.world, launched, "follow-up");
  await f.t3.threads.recordLaunchedThread(followUp.threadId);
  assert(
    (await report(f.world, followUp, {
      to: "finished",
      exit: "done",
      message: "Reviewed the spec.",
    })) === "ACCEPTED",
  );
  allTurnsEnd(f.world, followUp);

  // Act
  const run = await observeFor("observe the pass-through", f.world, worker.runId, () =>
    [...f.t3.threads.sends.values()].some((send) => send.payload.threadId === followUp.threadId),
  );

  // Assert
  expect(forwarded.continuationVisits.map((visit) => visit.kind)).toStrictEqual(["prompt"]);
  expect(run.continuationVisits.map((visit) => [visit.kind, visit.state])).toStrictEqual([
    ["prompt", "forwarded"],
    ["pass-through", "forwarded"],
  ]);
  expect(
    [...f.t3.threads.sends.values()].filter((send) => send.payload.threadId === worker.threadId),
  ).toHaveLength(1);
  expect(
    [...f.t3.threads.sends.values()].find((send) => send.payload.threadId === followUp.threadId)
      ?.payload.message,
  ).toContain("Reviewed the spec.");
});

it("a message arriving while the prompt is pending waits and passes through after the response", async (c) => {
  // Arrange
  const f = await prepared(c, queuedContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  const parallelRun = await observeFor("observe Parallel work", f.world, worker.runId, (detail) =>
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
  const queued = await observeFor("observe the wait", f.world, worker.runId, (detail) =>
    detail.continuationVisits.some((visit) => visit.state === "queued"),
  );
  await promptAnswered(f.world, worker, prompt);

  // Act
  const run = await observeFor("observe both messages forwarded", f.world, worker.runId, (detail) =>
    detail.continuationVisits.every((visit) => visit.state === "forwarded"),
  );

  // Assert
  expect(blockState(queued, "follow-up")).toBe("not-started");
  expect(run.continuationVisits.map((visit) => [visit.kind, visit.sourceBlockId])).toStrictEqual([
    ["prompt", "worker"],
    ["pass-through", "parallel-block"],
  ]);
  const toFollowUp = run.intents.filter((intent) => intent.blockId === "follow-up");
  expect(
    toFollowUp.map((intent) => [intent.sourceBlockId, intent.reportId !== null]),
  ).toStrictEqual([
    ["spec", true],
    ["spec", false],
  ]);
  expect(
    [...f.t3.threads.sends.values()].filter((send) => send.payload.threadId === worker.threadId),
  ).toHaveLength(1);
});

it("a revisit is not sent into a finished thread while a Continuation prompt there still owes its result", async (c) => {
  // Arrange
  const f = await prepared(c, revisitBesideContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  allTurnsEnd(f.world, sentTurnBegins(f.world, worker));
  const parallelRun = await observeFor("observe Parallel work", f.world, worker.runId, (detail) =>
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
  await observeFor("observe the prepared revisit", f.world, worker.runId, (detail) =>
    detail.intents.some((intent) => intent.blockId === "worker" && intent.kind === "send"),
  );

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(
    run.value.intents
      .filter((intent) => intent.blockId === "worker" && intent.kind === "send")
      .map((intent) => intent.state),
  ).toStrictEqual(["pending"]);
  expect(
    [...f.t3.threads.sends.values()].filter((send) => send.payload.threadId === worker.threadId),
  ).toHaveLength(1);
});

it("a chained Continuation sends its prompt to the original worker's thread", async (c) => {
  // Arrange
  const f = await prepared(c, chainedContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const spec = await promptSent(f.world, worker);
  await promptAnswered(f.world, worker, spec);

  // Act
  await observeFor(
    "observe the second prompt",
    f.world,
    worker.runId,
    (detail) => blockState(detail, "tickets") === "sent",
  );

  // Assert
  const sends = [...f.t3.threads.sends.values()];
  expect(sends.map((send) => send.payload.threadId)).toStrictEqual([
    worker.threadId,
    worker.threadId,
  ]);
  const tickets = promptOn(f.world, worker);
  expect(tickets.blockId).not.toBe(spec.blockId);
  expect(tickets.message).toContain("Split the spec into tickets.");
});

it("after a Human step the prompt goes to the worker before it, followed by the person's reply", async (c) => {
  // Arrange
  const f = await prepared(c, humanContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Ship it without SMS login.",
      })
    ).ok,
  );

  // Act
  await observeFor("observe the prompt", f.world, worker.runId, (detail) =>
    detail.intents.some((intent) => intent.blockId === "spec" && intent.state === "acknowledged"),
  );

  // Assert
  const prompt = promptOn(f.world, worker);
  expect(prompt.message).toContain(
    'Write the spec from what we agreed.\n\nReply from the Human step "Review" (Approve):\nShip it without SMS login.',
  );
  const block = await expectBlockInputs(c, f.f, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Ship it without SMS login.",
  });
  expect(block).toMatchObject({ state: "sent", visit: 1 });
});

it("a prompt sent into a worker whose block has a Revisit instruction does not carry the instruction", async (c) => {
  // Arrange
  const f = await prepared(c, instructedContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);

  // Act
  await observeFor(
    "observe the prompt",
    f.world,
    worker.runId,
    (detail) => blockState(detail, "spec") === "sent",
  );

  // Assert
  const prompt = promptOn(f.world, worker);
  expect(prompt.message).toContain("Write the spec from what we agreed.");
  expect(prompt.message).not.toContain("Revisit instruction");
  expect(prompt.message).not.toContain(REVISIT_INSTRUCTION);
});

it("restart neither resends a sent prompt nor forgets it", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  await f.f.close();
  const reopened = await f.h.open({ t3: f.t3 });
  c.onTestFinished(() => reopened.close());

  // Act
  const reconciled = await reopened.reconcileRuns();

  // Assert
  assert(reconciled.ok);
  const run = await reopened.getRun(worker.runId);
  assert(run.ok);
  expect(blockState(run.value, "spec")).toBe("sent");
  expect(f.t3.threads.sends.size).toBe(1);
});

it("a prompt turn that ends without a report is a missing report on the Continuation", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  const turn = sentTurnBegins(f.world, worker);
  allTurnsEnd(f.world, turn);

  // Act
  const run = await observeFor("observe the missing report", f.world, worker.runId, (detail) =>
    detail.attention.some((matter) => matter.kind === "missing-report" && !matter.settledAt),
  );

  // Assert
  expect(
    run.attention.filter((matter) => !matter.settledAt).map((matter) => matter.blockId),
  ).toStrictEqual(["spec"]);
  expect(blockState(run, "spec")).toBe("error");
  expect(blockState(run, "worker")).toBe("finished");
});

it("Archive stops a Continuation whose prompt is pending", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);

  // Act
  const archived = await f.f.archiveRun(worker.runId);

  // Assert
  assert(archived.ok);
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(blockState(run.value, "spec")).toBe("stopped");
  expect(run.value.continuationVisits.map((visit) => visit.state)).toStrictEqual(["cancelled"]);
});

it.for([
  { threads: "same", threadId: undefined, message: null },
  {
    threads: "different",
    threadId: "another-thread",
    message: "Implemented the requested result.",
  },
  { threads: "unconfirmed", threadId: null, message: "Implemented the requested result." },
])(
  "factory_get_block keeps a Continuation's prompt and report provenance ($threads threads)",
  async ({ threadId, message }, c) => {
    // Arrange
    const f = await prepared(c, continuationFlow);
    const worker = await workerAtWork(f.world, f.input);
    await resultReported(f.world, worker);
    const prompt = await promptSent(f.world, worker);
    capturedContinuationThread(f.h.databasePath, worker.runId, threadId);
    const run = await f.f.getRun(worker.runId);
    assert(run.ok);
    const args = { blockId: prompt.blockId };
    const client = await factoryMcpClient(c, f.f);

    // Act
    const block = await f.f.runtime.block({ arguments: args });
    const reply = await client.callTool({ name: "factory_get_block", arguments: args });

    // Assert
    expect(block).toStrictEqual({
      code: "BLOCK",
      runId: worker.runId,
      blockId: "spec",
      blockName: "Spec",
      invocationId: null,
      state: "sent",
      visit: 1,
      reason: "continuation",
      prompt: "Write the spec from what we agreed.",
      exits: [],
      output: { messageRequired: true, endings: [] },
      inputs: {
        input: f.input.input,
        images: [],
        results: [
          {
            reportId: run.value.reports[0]!.id,
            blockId: "worker",
            blockName: "Entry worker",
            exitName: "Done",
            message,
            threadLink: run.value.blocks.find((block) => block.blockId === "worker")!.link,
          },
        ],
        feedback: null,
      },
      allowedTransitions: ["working", "finished"],
    });
    expect(reply.isError).toBe(false);
    const { runId: _run, blockId: _block, invocationId: _invocation, ...visit } = block;
    const { reportId: _report, blockId: _source, ...delivered } = block.inputs!.results[0]!;
    expect(toolReply(reply)).toStrictEqual({
      ...visit,
      link: { label: expect.any(String), url: expect.any(String) },
      inputs: { ...block.inputs, results: [delivered] },
    });
    expect(await f.f.getRun(worker.runId)).toStrictEqual(run);
    expect(prompt.message).not.toContain("Implemented the requested result.");
  },
);

it("factory_get_block shows the endings a Continuation's output is wired to", async (c) => {
  // Arrange
  const f = await prepared(c, continuationEndingFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);

  // Act
  const block = await f.f.runtime.block({ arguments: { blockId: prompt.blockId } });

  // Assert
  expect(block).toMatchObject({
    reason: "continuation",
    exits: [],
    output: {
      messageRequired: true,
      endings: [
        {
          id: "shipped",
          name: "Shipped",
          description: "The work is merged.",
          output: "required",
          outputDescription: "The merge commit.",
        },
      ],
    },
  });
});

it("Request report on a Continuation asks the worker's thread once, under the Continuation's Block id", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  allTurnsEnd(f.world, sentTurnBegins(f.world, worker));
  await observeFor("observe the missing report", f.world, worker.runId, (detail) =>
    detail.attention.some((matter) => matter.kind === "missing-report" && !matter.settledAt),
  );

  // Act
  const requested = await f.f.requestReport(worker.runId, { blockId: "spec" });

  // Assert
  assert(requested.ok);
  const sends = [...f.t3.threads.sends.values()].filter(
    (send) => send.payload.threadId === worker.threadId,
  );
  expect(sends).toHaveLength(2);
  expect(promptOn(f.world, worker).blockId).toBe(prompt.blockId);
  expect(sends[1]!.payload.message).toContain("AgentEasel Request report");
});

it("a Continuation prompt T3 Code cancels before it starts, first seen beside a running later turn, shows a Problem in work history", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  const prompt = [...f.t3.threads.sends.values()].at(-1)!.reference.runId;
  f.t3.threads.queuedRunCancelled(worker.threadId, prompt, { startedAt: null });
  turnBegins(f.world, worker, "execution-next");

  // Act
  await f.f.reconcileRuns();

  // Assert
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(run.value.executions.find((e) => e.executionId === prompt)).toMatchObject({
    blockId: "spec",
    engineStatus: "cancelled",
    problem: "execution-failed",
  });
});

it("a Continuation's follow-up provider turn keeps the source worker finished and advances the Continuation's execution", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  const promptTurn = sentTurnBegins(f.world, worker);
  allTurnsEnd(f.world, promptTurn);
  const followUp = turnBegins(f.world, worker, "provider-follow-up");

  // Act
  assert((await f.f.reconcileRuns()).ok);
  const duringFollowUp = await f.f.getRun(worker.runId);

  // Assert
  assert(duringFollowUp.ok);
  expect(blockState(duringFollowUp.value, "worker")).toBe("finished");
  expect(duringFollowUp.value.blocks.find((block) => block.blockId === "worker")?.executionId).toBe(
    worker.executionId,
  );
  expect(blockState(duringFollowUp.value, "spec")).toBe("sent");
  expect(duringFollowUp.value.blocks.find((block) => block.blockId === "spec")).toMatchObject({
    executionId: followUp.executionId,
    engineStatus: "running",
  });
  expect(
    duringFollowUp.value.executions.find((e) => e.executionId === followUp.executionId),
  ).toMatchObject({
    blockId: "spec",
    engineStatus: "running",
  });
});

it("an unrecorded turn after a Continuation forwards falls back to the source worker Block", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  const promptTurn = sentTurnBegins(f.world, worker);
  allTurnsEnd(f.world, promptTurn);
  const followUp = turnBegins(f.world, worker, "provider-follow-up");
  assert(
    (
      await f.world.factory.runtime.submit({
        arguments: { blockId: prompt.blockId, to: "finished", message: "Spec written." },
      })
    ).code === "ACCEPTED",
  );
  allTurnsEnd(f.world, followUp);
  await observeFor(
    "observe the forwarded response",
    f.world,
    worker.runId,
    (detail) => blockState(detail, "spec") === "pass-through",
  );
  turnBegins(f.world, worker, "owner-follow-up");

  // Act
  assert((await f.f.reconcileRuns()).ok);

  // Assert
  const afterForward = await f.f.getRun(worker.runId);
  assert(afterForward.ok);
  expect(blockState(afterForward.value, "spec")).toBe("pass-through");
  expect(
    afterForward.value.executions.find((e) => e.executionId === "owner-follow-up"),
  ).toMatchObject({
    blockId: "worker",
    engineStatus: "running",
  });
});

it("a follow-up provider turn during a sent Continuation that ends without a report is a missing report on the Continuation", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  allTurnsEnd(f.world, sentTurnBegins(f.world, worker));
  const followUp = turnBegins(f.world, worker, "provider-follow-up");
  allTurnsEnd(f.world, followUp);

  // Act
  const run = await observeFor("observe the missing report", f.world, worker.runId, (detail) =>
    detail.attention.some((matter) => matter.kind === "missing-report" && !matter.settledAt),
  );

  // Assert
  expect(
    run.attention
      .filter((matter) => !matter.settledAt)
      .map((matter) => [matter.blockId, matter.kind]),
  ).toStrictEqual([["spec", "missing-report"]]);
  expect(blockState(run, "spec")).toBe("error");
  expect(blockState(run, "worker")).toBe("finished");
});

it("a follow-up provider turn during a sent Continuation that fails raises execution-failed on the Continuation", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  await promptSent(f.world, worker);
  allTurnsEnd(f.world, sentTurnBegins(f.world, worker));
  const followUp = turnBegins(f.world, worker, "provider-follow-up");
  allTurnsEnd(f.world, followUp, "failed");

  // Act
  assert((await f.f.reconcileRuns()).ok);

  // Assert
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(
    run.value.attention
      .filter((matter) => !matter.settledAt)
      .map((matter) => [matter.blockId, matter.kind]),
  ).toStrictEqual([["spec", "execution-failed"]]);
  expect(blockState(run.value, "spec")).toBe("error");
  expect(blockState(run.value, "worker")).toBe("finished");
});

it("a queued turn cancelled before it starts after a Continuation reports finished does not block forwarding", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  const promptTurn = sentTurnBegins(f.world, worker);
  assert(
    (
      await f.world.factory.runtime.submit({
        arguments: { blockId: prompt.blockId, to: "finished", message: "Spec written." },
      })
    ).code === "ACCEPTED",
  );
  allTurnsEnd(f.world, promptTurn);
  f.t3.threads.queuedRunCancelled(worker.threadId, "execution-queued", { startedAt: null });

  // Act
  assert((await f.f.reconcileRuns()).ok);

  // Assert
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(blockState(run.value, "spec")).toBe("pass-through");
  expect(run.value.attention.filter((a) => a.kind === "execution-failed" && !a.settledAt)).toEqual(
    [],
  );
  expect(run.value.executions.find((e) => e.executionId === "execution-queued")).toMatchObject({
    blockId: "spec",
    engineStatus: "cancelled",
    problem: null,
  });
});

it("a queued turn cancelled before it starts after a Continuation reports finished keeps no Problem beside a later running turn", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const prompt = await promptSent(f.world, worker);
  const promptTurn = sentTurnBegins(f.world, worker);
  assert(
    (
      await f.world.factory.runtime.submit({
        arguments: { blockId: prompt.blockId, to: "finished", message: "Spec written." },
      })
    ).code === "ACCEPTED",
  );
  allTurnsEnd(f.world, promptTurn);
  f.t3.threads.queuedRunCancelled(worker.threadId, "execution-queued", { startedAt: null });
  turnBegins(f.world, worker, "execution-next");

  // Act
  assert((await f.f.reconcileRuns()).ok);

  // Assert
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(run.value.attention.filter((a) => a.kind === "execution-failed" && !a.settledAt)).toEqual(
    [],
  );
  expect(run.value.executions.find((e) => e.executionId === "execution-queued")).toMatchObject({
    blockId: "spec",
    engineStatus: "cancelled",
    problem: null,
  });
});

it("a source worker's engineStatus refreshes to completed when a Continuation starts before the worker's completion was observed", async (c) => {
  // Arrange
  const f = await prepared(c, continuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  assert((await report(f.world, worker, finishedReport())) === "ACCEPTED");
  allTurnsEnd(f.world, worker);
  failNextThreadRead(f.t3.threads, worker.threadId);
  await promptSent(f.world, worker);
  sentTurnBegins(f.world, worker);

  // Act
  assert((await f.f.reconcileRuns()).ok);

  // Assert
  const run = await f.f.getRun(worker.runId);
  assert(run.ok);
  expect(run.value.blocks.find((block) => block.blockId === "worker")).toMatchObject({
    state: "finished",
    executionId: worker.executionId,
    engineStatus: "completed",
  });
});
