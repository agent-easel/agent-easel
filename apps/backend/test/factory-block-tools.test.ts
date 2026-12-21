import { assert, expect, it } from "@effect/vitest";
import { DatabaseSync } from "node:sqlite";
import { prepared } from "./support/prepared-runner.ts";
import { expectBlockInputs, factoryMcpClient, toolReply } from "./support/factory-mcp.ts";
import { launchedBlockId, workerMessage } from "./support/run-worker.ts";
import {
  REVISIT_INSTRUCTION,
  blockExit,
  endingFlow,
  finishedReport,
  handoffFlow,
  launchUncertain,
  observeFor,
  replyTurnRunning,
  report,
  resultReleasedToSameWorker,
  resultReleasedToSecondWorker,
  resultReported,
  sentTurnBegins,
  workerAtWork,
  workerFinal,
  workingReport,
  workingReportedIdle,
} from "./support/scenarios.ts";

/** Entry worker's Agent has Done and Blocked; the Flow hides Blocked and adds a local Escalate. */
const exitVariant = {
  exits: [
    blockExit("done", "Done", "Completed"),
    blockExit("blocked", "Blocked", "Explain the blocker.", true),
  ],
  hiddenExitIds: ["blocked"],
  localExits: [blockExit("escalate", "Escalate", "", true)],
};

it("factory_get_block reads the Block named by the id in its launch message", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result).toMatchObject({
    code: "BLOCK",
    state: "working",
    visit: 1,
    reason: "first",
    exits: [{ id: "done", name: "Done", description: "Completed", messageRequired: false }],
    inputs: {
      input: "Improve search\nKeep it accessible.",
      results: [],
      feedback: null,
    },
    allowedTransitions: ["working", "finished"],
  });
  await expectBlockInputs(c, fixture.f, fixture.blockId, "first", {
    input: "Improve search\nKeep it accessible.",
    images: [],
    results: [],
    feedback: null,
  });
});

it("factory_get_block lists the Agent's visible exits, then the Flow's local exits, with description and message requirement", async (c) => {
  // Arrange
  const setup = await prepared(c, exitVariant);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result.exits).toStrictEqual([
    { id: "done", name: "Done", description: "Completed", messageRequired: false, endings: [] },
    { id: "escalate", name: "Escalate", description: "", messageRequired: true, endings: [] },
  ]);
});

it("a finished report on an exit hidden in the Run's Flow is refused with the Block's exits", async (c) => {
  // Arrange
  const setup = await prepared(c, exitVariant);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: {
      blockId: fixture.blockId,
      to: "finished",
      exit: "Blocked",
      message: "Waiting on credentials.",
    },
  });

  // Assert
  expect(result).toMatchObject({ code: "INVALID_EXIT", allowedExits: ["Done", "Escalate"] });
});

it("the launch message states the Block id and issues no tool ref", async (c) => {
  // Arrange
  const fixture = await prepared(c);
  assert((await fixture.f.startRun(fixture.input)).ok);

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  const message = [...fixture.t3.threads.launches.values()][0]?.payload.message;
  expect(message).toMatch(workerMessage("Follow repository instructions."));
  expect(message).not.toContain("AgentEasel tool ref");
});

it("a call without a Block id is refused with repair guidance", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: {} });

  // Assert
  expect(result).toMatchObject({
    code: "BLOCK_ID_REQUIRED",
    next: expect.stringContaining("Factory Block id line"),
  });
});

it("a report without a Block id tells the Worker where to find it", async (c) => {
  // Arrange
  const { f } = await prepared(c);

  // Act
  const result = await f.runtime.submit({ arguments: workingReport() });

  // Assert
  expect(result).toMatchObject({
    code: "BLOCK_ID_REQUIRED",
    reason: expect.stringContaining("need the Block id"),
    next: expect.stringContaining("Pass blockId from the Factory Block id line"),
  });
});

it.for([
  { to: "done" },
  { to: "finished", exit: 1 },
  { to: "working", message: false },
  { to: "working", unexpected: true },
])(
  "a report with invalid arguments tells the Worker to check the tool schema (%j)",
  async (args, c) => {
    // Arrange
    const { f, world, input } = await prepared(c);
    const { blockId } = await workerAtWork(world, input);

    // Act
    const result = await f.runtime.submit({ arguments: { blockId, ...args } });

    // Assert
    expect(result).toMatchObject({
      code: "INVALID_ARGUMENT",
      reason: expect.stringContaining("unexpected argument or argument type"),
      next: expect.stringMatching(
        /read the tool's input schema.*send only its documented arguments/i,
      ),
    });
  },
);

const reportRecovery = {
  reason: expect.stringContaining("could not record this report"),
  next: expect.stringMatching(
    /read your Block with factory_get_block before reporting again.*do not repeat the task/i,
  ),
};

it("a report interrupted by storage failure gives the Worker recovery guidance", async (c) => {
  // Arrange
  const { f, h, world, input } = await prepared(c);
  const { blockId } = await workerAtWork(world, input);
  using database = new DatabaseSync(h.databasePath);
  database.exec(
    "CREATE TRIGGER interrupt_report BEFORE INSERT ON runtime_reports BEGIN SELECT RAISE(ABORT, 'storage interrupted'); END",
  );

  // Act
  const result = await f.runtime.submit(workerFinal(blockId));

  // Assert
  expect(result).toMatchObject({ code: "RUNTIME_UNAVAILABLE", ...reportRecovery });
});

it("a report sent to a Runner that lost ownership gives the Worker recovery guidance", async (c) => {
  // Arrange
  const { f, h, world, input } = await prepared(c);
  const { blockId } = await workerAtWork(world, input);
  using database = new DatabaseSync(h.databasePath);
  database.exec("UPDATE runner_owner SET token = 'replacement-owner' WHERE singleton = 1");

  // Act
  const result = await f.runtime.submit(workerFinal(blockId));

  // Assert
  expect(result).toMatchObject({ code: "RUNNER_UNAVAILABLE", ...reportRecovery });
});

it("a finished report whose captured route has a missing recipient gives the Worker recovery guidance", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const { blockId, runId } = await workerAtWork(setup.world, setup.input);
  using database = new DatabaseSync(setup.h.databasePath, { enableForeignKeyConstraints: false });
  database
    .prepare(
      "INSERT INTO flow_revision_connections (flow_revision_id, ordinal, source_block_id, exit_id, target_block_id) SELECT flow_revision_id, 0, 'worker', 'done', 'missing-recipient' FROM runs WHERE id = ?",
    )
    .run(runId);
  await setup.reopen();

  // Act
  const result = await setup.f.runtime.submit(workerFinal(blockId));

  // Assert
  expect(result).toMatchObject({ code: "INVALID_RECIPIENT", ...reportRecovery });
});

it("an unknown Block id is refused with repair guidance", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: { ...workerFinal("not-a-block").arguments },
  });

  // Assert
  expect(result).toMatchObject({
    code: "UNKNOWN_BLOCK",
    reason: "No Factory Block has this Block id.",
    next: expect.stringContaining("Factory Block id line"),
  });
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.reports).toStrictEqual([]);
  expect(run.value.attention).toStrictEqual([]);
});

it("a worker reads its Block while AgentEasel is still confirming its launch", async (c) => {
  // Arrange
  const setup = await prepared(c);
  setup.t3.threads.discoverAvailable = false;
  const fixture = { ...setup, ...(await launchUncertain(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({
    arguments: { blockId: launchedBlockId(fixture.t3) },
  });

  // Assert
  expect(result).toMatchObject({ code: "BLOCK", visit: 1, reason: "first" });
});

it("a worker resumed by the user's reply reads its Block and may report again", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const idle = await workingReportedIdle(setup.world, atWork);
  const fixture = { ...setup, ...(await replyTurnRunning(setup.world, idle)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result).toMatchObject({
    code: "BLOCK",
    visit: 1,
    allowedTransitions: ["working", "finished"],
  });
});

it("a downstream worker retrieves its incoming result and the Block that produced it", async (c) => {
  // Arrange
  const setup = await prepared(c, handoffFlow);
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  await resultReleasedToSecondWorker(setup.world, reported);
  const fixture = { ...setup, ...reported };
  const run = await fixture.f.getRun(atWork.runId);
  assert(run.ok);
  const client = await factoryMcpClient(c, fixture.f);
  const args = { blockId: launchedBlockId(fixture.t3, "Parallel work") };

  // Act
  const result = await fixture.f.runtime.block({ arguments: args });
  const reply = await client.callTool({ name: "factory_get_block", arguments: args });

  // Assert
  expect(result.inputs).toStrictEqual({
    input: fixture.input.input,
    images: [],
    results: [
      {
        reportId: run.value.reports[0]!.id,
        blockId: "worker",
        blockName: "Entry worker",
        exitName: "Done",
        message: "Implemented the requested result.",
        threadLink: run.value.blocks.find((block) => block.blockId === "worker")!.link,
      },
    ],
    feedback: null,
  });
  expect(reply.isError).toBe(false);
  expect(toolReply(reply)).toStrictEqual({ ...result, link: expect.any(Object) });
  const { tools } = await client.listTools();
  const description = tools.find((tool) => tool.name === "factory_get_block")?.description;
  expect(description).toContain("inputs.results with inputs.feedback null");
  expect(description).toContain(
    "Confirmed same-thread report Continuations keep provenance with a null message",
  );
  expect(await fixture.f.getRun(atWork.runId)).toStrictEqual(run);
});

it("a revisit message states the same Block id as the launch", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true });
  const atWork = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  expect([...fixture.t3.threads.sends.values()][0]?.payload.message).toContain(
    `Factory Block id: ${fixture.blockId}.`,
  );
});

it("a feedback revisit carries the Revisit instruction under its conflict rule, then the incoming result", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const atWork = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  expect([...fixture.t3.threads.sends.values()][0]?.payload.message).toBe(
    `Factory Block id: ${fixture.blockId}.\n\n` +
      "Revisit instruction for this later visit of your Block. It decides the scope of this visit; your Agent's role, criteria, exits and reporting rules still apply. A narrower scope never permits skipping a required check or accepting a defect that has evidence; if you cannot reconcile the two, say so in your report. Your Block's previous finished result is available from factory_get_run.\n" +
      "Verify the fixes and the newly affected scope.\n\nIncoming message:\nImplemented the requested result.",
  );
});

it("a revisit with a Revisit instruction shows an empty incoming result as (no message)", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const atWork = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...(await resultReported(setup.world, atWork, { message: "" })) };

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  expect([...fixture.t3.threads.sends.values()][0]?.payload.message).toMatch(
    /\nVerify the fixes and the newly affected scope\.\n\nIncoming message:\n\(no message\)$/,
  );
});

it("a revisit without a Revisit instruction is the incoming result alone, as before", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true });
  const atWork = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  const send = [...fixture.t3.threads.sends.values()][0]?.payload;
  expect(send?.freshContext).toBeUndefined();
  expect(send?.message).toBe(
    `Factory Block id: ${fixture.blockId}.\n\nImplemented the requested result.`,
  );
});

it("a fresh-context revisit queues with freshContext and resends the skill header, Agent prompt and incoming message", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitContext: "fresh" });
  const atWork = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  const send = [...fixture.t3.threads.sends.values()][0]?.payload;
  expect(send?.freshContext).toBe(true);
  expect(send?.message).toBe(
    "$factory-block\n\n" +
      `Factory Block id: ${fixture.blockId}. Use it as blockId on factory-runtime for factory_get_block and factory_update_block.\n\n` +
      "Follow repository instructions.\n\nIncoming message:\nImplemented the requested result.",
  );
});

it("a fresh-context revisit with a Revisit instruction includes the Agent prompt, the instruction and the incoming message", async (c) => {
  // Arrange
  const setup = await prepared(c, {
    revisit: true,
    revisitContext: "fresh",
    revisitInstruction: REVISIT_INSTRUCTION,
  });
  const atWork = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...(await resultReported(setup.world, atWork)) };

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  const send = [...fixture.t3.threads.sends.values()][0]?.payload;
  expect(send?.freshContext).toBe(true);
  expect(send?.message).toBe(
    "$factory-block\n\n" +
      `Factory Block id: ${fixture.blockId}. Use it as blockId on factory-runtime for factory_get_block and factory_update_block.\n\n` +
      "Follow repository instructions.\n\n" +
      "Revisit instruction for this later visit of your Block. It decides the scope of this visit; your Agent's role, criteria, exits and reporting rules still apply. A narrower scope never permits skipping a required check or accepting a defect that has evidence; if you cannot reconcile the two, say so in your report. Your Block's previous finished result is available from factory_get_run.\n" +
      "Verify the fixes and the newly affected scope.\n\nIncoming message:\nImplemented the requested result.",
  );
});

it("starting a Flow with a fresh-context revisit block is refused when T3 Code does not support freshContext", async (c) => {
  // Arrange
  const fixture = await prepared(c, { revisit: true, revisitContext: "fresh" });
  fixture.t3.contract.support.freshContextSend = false;

  // Act
  const result = await fixture.f.startRun(fixture.input);

  // Assert
  assert(!result.ok);
  expect(result.error.issues).toContainEqual(
    expect.objectContaining({ code: "fresh_context_unsupported", path: "connection.contract" }),
  );
});

it("the first visit carries the Agent prompt without the Revisit instruction", async (c) => {
  // Arrange
  const fixture = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  assert((await fixture.f.startRun(fixture.input)).ok);

  // Act
  assert((await fixture.f.reconcileRuns()).ok);

  // Assert
  expect([...fixture.t3.threads.launches.values()][0]?.payload.message).toMatch(
    workerMessage("Follow repository instructions."),
  );
});

it("a later visit's Block read returns the Revisit instruction with its conflict rule", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const fixture = { ...setup, ...(await resultReleasedToSameWorker(setup.world, reported)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result).toMatchObject({
    code: "BLOCK",
    visit: 2,
    revisitInstruction: "Verify the fixes and the newly affected scope.",
    revisitRule:
      "It decides the scope of this visit; your Agent's role, criteria, exits and reporting rules still apply. A narrower scope never permits skipping a required check or accepting a defect that has evidence; if you cannot reconcile the two, say so in your report.",
  });
});

it("a first visit's Block read omits the Revisit instruction", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result).toMatchObject({ code: "BLOCK", visit: 1 });
  expect(result).not.toHaveProperty("revisitInstruction");
  expect(result).not.toHaveProperty("revisitRule");
});

it("the Run read still returns a Block's previous finished result while its later visit is working", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true, revisitInstruction: REVISIT_INSTRUCTION });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork, { message: "Found two defects." });
  const released = await resultReleasedToSameWorker(setup.world, reported);
  const worker = sentTurnBegins(setup.world, released);
  const fixture = { ...setup, ...worker };
  assert(
    (await report(fixture.world, worker, workingReport("Checking the fixes."))) === "ACCEPTED",
  );

  // Act
  const result = await fixture.f.runtime.run({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result).toMatchObject({
    code: "RUN",
    blocks: [{ blockId: "worker", state: "working", result: "Found two defects." }],
  });
});

it("a revisit's report applies to the Block's current activation", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const released = await resultReleasedToSameWorker(setup.world, reported);
  const worker = sentTurnBegins(setup.world, released);
  const fixture = { ...setup, ...worker };

  // Act
  const result = await fixture.f.runtime.submit(workerFinal(fixture.blockId));

  // Assert
  expect(result.code).toBe("ACCEPTED");
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.activations).toHaveLength(2);
  expect(run.value.reports.map((report) => report.activationId)).toStrictEqual(
    run.value.activations.map((activation) => activation.id),
  );
});

it("a revisit reads only the result that activated it rather than its own newer result", async (c) => {
  // Arrange
  const setup = await prepared(c, { revisit: true });
  const atWork = await workerAtWork(setup.world, setup.input);
  const reported = await resultReported(setup.world, atWork);
  const released = await resultReleasedToSameWorker(setup.world, reported);
  const worker = sentTurnBegins(setup.world, released);
  const fixture = { ...setup, ...worker };
  assert((await report(fixture.world, worker, finishedReport())) === "ACCEPTED");
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result.code).toBe("BLOCK");
  expect(result.inputs?.results).toMatchObject([{ reportId: run.value.reports[0]?.id }]);
  expect(result.inputs?.results).toHaveLength(1);
});

it("factory_get_run returns the Run of the named Block and each Block's state", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);

  // Act
  const result = await fixture.f.runtime.run({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result).toMatchObject({
    code: "RUN",
    id: fixture.runId,
    number: 1,
    title: "Improve search",
    input: "Improve search\nKeep it accessible.",
    state: "active",
    startedAt: run.value.startedAt,
    blocks: [{ blockId: "worker", name: "Entry worker", state: "working", result: null }],
  });
  expect(result.result).toBeNull();
  expect(result).not.toHaveProperty("subflows");
});

const clippedInput = { text: "😀".repeat(2_000), truncated: true, length: 2_001 };

it.for([
  {
    inputLength: 10,
    outputLength: 10,
    expectedInput: "😀".repeat(10),
    expectedBlockResult: "🦊".repeat(10),
    expectedOutput: "🦊".repeat(10),
  },
  {
    inputLength: 2_000,
    outputLength: 1_500,
    expectedInput: "😀".repeat(2_000),
    expectedBlockResult: "🦊".repeat(1_500),
    expectedOutput: "🦊".repeat(1_500),
  },
  {
    inputLength: 2_001,
    outputLength: 3_000,
    expectedInput: clippedInput,
    expectedBlockResult: { text: "🦊".repeat(1_500), truncated: true, length: 3_000 },
    expectedOutput: "🦊".repeat(3_000),
  },
  {
    inputLength: 2_001,
    outputLength: 3_001,
    expectedInput: clippedInput,
    expectedBlockResult: { text: "🦊".repeat(1_500), truncated: true, length: 3_001 },
    expectedOutput: { text: "🦊".repeat(3_000), truncated: true, length: 3_001 },
  },
])(
  "factory_get_run bounds Unicode text ($inputLength input, $outputLength result)",
  async ({ inputLength, outputLength, expectedInput, expectedBlockResult, expectedOutput }, c) => {
    // Arrange
    const { f, world, input } = await prepared(c, endingFlow("required"));
    const worker = await workerAtWork(world, { ...input, input: "😀".repeat(inputLength) });
    await resultReported(world, worker, { message: "🦊".repeat(outputLength) });
    await observeFor("Run result recorded", world, worker.runId, (run) => run.result !== null);

    // Act
    const result = await f.runtime.run({ arguments: { blockId: worker.blockId } });

    // Assert
    expect(result).toMatchObject({
      code: "RUN",
      input: expectedInput,
      blocks: [{ result: expectedBlockResult }],
      result: { endingName: "Shipped", output: expectedOutput },
    });
  },
);

it.for(["EASEL-N", "#EASEL-N", "easel-N", "EASEL-00N", "N", "#N", "EASEL-0000000000000000N", "id"])(
  "factory_get_run accepts %s for the Run resolved by blockId",
  async (format, c) => {
    // Arrange
    const setup = await prepared(c);
    const worker = await workerAtWork(setup.world, setup.input);
    const detail = await setup.f.getRun(worker.runId);
    assert(detail.ok);
    const client = await factoryMcpClient(c, setup.f);
    const run = format.replace("N", String(detail.value.number)).replace("id", worker.runId);

    // Act
    const result = await client.callTool({
      name: "factory_get_run",
      arguments: { blockId: worker.blockId, run },
    });

    // Assert
    expect(result.isError).toBe(false);
    expect(toolReply(result)).toMatchObject({
      code: "RUN",
      id: worker.runId,
      number: detail.value.number,
    });
  },
);

it.for(["EASELN", "EASEL N", "E-N", "R-N", "GH-N", "run-N", "Run N"])(
  "factory_get_run rejects malformed %s for the Block’s own Run number",
  async (format, c) => {
    // Arrange
    const setup = await prepared(c);
    const worker = await workerAtWork(setup.world, setup.input);
    const detail = await setup.f.getRun(worker.runId);
    assert(detail.ok);
    const client = await factoryMcpClient(c, setup.f);

    // Act
    const result = await client.callTool({
      name: "factory_get_run",
      arguments: { blockId: worker.blockId, run: format.replace("N", String(detail.value.number)) },
    });

    // Assert
    expect(result.isError).toBe(true);
    expect(toolReply(result).code).toBe("RUN_REFERENCE_MISMATCH");
  },
);

it("factory_get_run refuses a real different Run without disclosing it", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const worker = await workerAtWork(setup.world, setup.input);
  const other = await setup.f.startRun({
    ...setup.input,
    requestId: "other",
    title: "Other private Run",
  });
  assert(other.ok);
  const client = await factoryMcpClient(c, setup.f);

  // Act
  const result = await client.callTool({
    name: "factory_get_run",
    arguments: { blockId: worker.blockId, run: "EASEL-" + other.value.number },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result)).toStrictEqual({
    code: "RUN_REFERENCE_MISMATCH",
    reason: "This reference does not name your Block's Run.",
    next: "Use your Block's Run id or its number as EASEL-12, or omit run.",
  });
});

it.for([
  [{ run: "EASEL-1" }, "BLOCK_ID_REQUIRED"],
  [{ blockId: "unknown", run: "EASEL-1" }, "UNKNOWN_BLOCK"],
] as const)("factory_get_run keeps the Block id boundary (%s)", async ([args, code], c) => {
  // Arrange
  const setup = await prepared(c);
  await workerAtWork(setup.world, setup.input);
  const client = await factoryMcpClient(c, setup.f);

  // Act
  const result = await client.callTool({ name: "factory_get_run", arguments: args });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result).code).toBe(code);
});

it.for(["", "  ", 1, null])("factory_get_run refuses invalid explicit run %j", async (run, c) => {
  // Arrange
  const setup = await prepared(c);
  const worker = await workerAtWork(setup.world, setup.input);
  const client = await factoryMcpClient(c, setup.f);

  // Act
  const result = await client.callTool({
    name: "factory_get_run",
    arguments: { blockId: worker.blockId, run },
  });

  // Assert
  expect(result.isError).toBe(true);
  expect(toolReply(result).code).toBe("INVALID_RUN_REFERENCE");
});

it("a worker reports its result by naming its Block id", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_update_block",
    arguments: workerFinal(fixture.blockId).arguments,
  });

  // Assert
  expect(result.isError).toBeFalsy();
  expect(toolReply(result)).toStrictEqual({
    code: "ACCEPTED",
    reportId: expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
    acceptedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
    state: "working",
    allowedTransitions: ["working", "finished"],
    next: expect.stringMatching(/^(?=[^\n]*\bsettles?\b)[^.!?\n]{1,108}\.$/),
  });
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.reports).toMatchObject([
    { blockId: "worker", status: "finished", exitId: "done" },
  ]);
});

it.for([workingReport(), finishedReport()])(
  "an identical repeated $to report returns the original acknowledgement without recording again",
  async (report, c) => {
    // Arrange
    const setup = await prepared(c);
    const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
    const request = { arguments: { blockId: fixture.blockId, ...report } };
    const first = await fixture.f.runtime.submit(request);
    assert(first.code === "ACCEPTED");
    const before = await fixture.f.getRun(fixture.runId);
    assert(before.ok);

    // Act
    const result = await fixture.f.runtime.submit(request);

    // Assert
    expect(result).toStrictEqual(first);
    const run = await fixture.f.getRun(fixture.runId);
    assert(run.ok);
    expect(run.value.reports).toStrictEqual(before.value.reports);
    expect(run.value.events).toStrictEqual(before.value.events);
  },
);

it("a retired waiting report is refused with guidance and leaves the Block's working report current", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const worker = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...worker };
  assert((await report(fixture.world, worker, workingReport())) === "ACCEPTED");

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: { blockId: fixture.blockId, to: "waiting", message: "Which audience?" },
  });

  // Assert
  expect(result).toMatchObject({
    code: "WAITING_RETIRED",
    reason: expect.stringContaining("questions to the user need no report"),
    next: expect.stringContaining("final chat message"),
  });
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({
    state: "working",
    reportStatus: "working",
    workingMessage: "Opened PR #42; waiting for its CI checks.",
  });
  expect(run.value.attention).toStrictEqual([]);
});

it("a working Block update is accepted with its message and selects no result", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };
  const client = await factoryMcpClient(c, fixture.f);

  // Act
  const result = await client.callTool({
    name: "factory_update_block",
    arguments: {
      blockId: fixture.blockId,
      to: "working",
      message: "Opened PR #42; waiting for its CI checks.",
    },
  });

  // Assert
  expect(result.isError).toBeFalsy();
  expect(toolReply(result)).toStrictEqual({
    code: "ACCEPTED",
    reportId: expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
    acceptedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
    state: "working",
    allowedTransitions: ["working", "finished"],
    next: expect.stringMatching(/^(?=[^\n]*\bfinished\b)[^.!?\n]{1,108}\.$/),
  });
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({
    state: "working",
    reportStatus: "working",
    workingMessage: "Opened PR #42; waiting for its CI checks.",
  });
  expect(run.value.executions).toMatchObject([
    { executionId: "execution-1", reportStatus: "working" },
  ]);
  expect(run.value.reports).toStrictEqual([]);
});

it("a later finished report replaces the Block's working report", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const worker = await workerAtWork(setup.world, setup.input);
  const fixture = { ...setup, ...worker };
  assert((await report(fixture.world, worker, workingReport())) === "ACCEPTED");

  // Act
  const result = await fixture.f.runtime.submit(workerFinal(fixture.blockId));

  // Assert
  expect(result.code).toBe("ACCEPTED");
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ reportStatus: "finished", workingMessage: null });
  expect(run.value.reports).toMatchObject([{ status: "finished", exitId: "done" }]);
});

it("a working report without a message is refused with repair guidance", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: { blockId: fixture.blockId, to: "working", message: "  " },
  });

  // Assert
  expect(result).toMatchObject({
    code: "MESSAGE_REQUIRED",
    reason: expect.stringContaining("needs a message"),
    next: expect.stringContaining("what you are doing or waiting on"),
  });
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ reportStatus: null, workingMessage: null });
});

it("a working report that selects an exit is refused with repair guidance", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: {
      blockId: fixture.blockId,
      to: "working",
      exit: "Done",
      message: "Waiting for CI.",
    },
  });

  // Assert
  expect(result).toMatchObject({
    code: "EXIT_NOT_ALLOWED",
    reason: expect.stringContaining("Only a finished report selects an exit"),
    next: expect.stringContaining("Remove the exit"),
  });
  const run = await fixture.f.getRun(fixture.runId);
  assert(run.ok);
  expect(run.value.blocks[0]).toMatchObject({ reportStatus: null, workingMessage: null });
});

it("an unknown exit names the exits captured for that Block", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: {
      blockId: fixture.blockId,
      to: "finished",
      exit: "nope",
      message: "Tried another exit.",
    },
  });

  // Assert
  expect(result).toMatchObject({
    code: "INVALID_EXIT",
    allowedExits: ["Done"],
    reason: expect.stringContaining("does not identify exactly one captured Block exit"),
    next: expect.stringContaining("Use factory_get_block to read the allowed exits"),
  });
});

it("a finished report without a message is accepted when that exit does not require a message", async (c) => {
  // Arrange
  const setup = await prepared(c);
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: { blockId: fixture.blockId, to: "finished", exit: "Done" },
  });

  // Assert
  expect(result.code).toBe("ACCEPTED");
});

it("a finished report without a message is refused when that exit requires a message", async (c) => {
  // Arrange
  const setup = await prepared(c, { exits: [blockExit("done", "Done", "Completed", true)] });
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: { blockId: fixture.blockId, to: "finished", exit: "Done" },
  });

  // Assert
  expect(result).toMatchObject({
    code: "FEEDBACK_REQUIRED",
    reason: expect.stringContaining("requires a message"),
    next: expect.stringContaining("Add the result message without repeating the task"),
  });
});

const SHIPPED = (output: string) => ({
  id: "shipped",
  name: "Shipped",
  description: "The work is merged.",
  output,
  outputDescription: "The merge commit.",
});

it("factory_get_block lists the endings an exit is wired to, and a Required one makes the exit message-required", async (c) => {
  // Arrange
  const setup = await prepared(c, endingFlow("required"));
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result.exits).toStrictEqual([
    {
      id: "done",
      name: "Done",
      description: "Completed",
      messageRequired: true,
      endings: [SHIPPED("required")],
    },
  ]);
});

it("factory_get_block keeps an exit's own message requirement when its wired ending needs no output", async (c) => {
  // Arrange
  const setup = await prepared(c, endingFlow("optional"));
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.block({ arguments: { blockId: fixture.blockId } });

  // Assert
  expect(result.exits).toMatchObject([{ messageRequired: false, endings: [SHIPPED("optional")] }]);
});

it("a blank finished report on an exit wired to a Required ending is refused with FEEDBACK_REQUIRED", async (c) => {
  // Arrange
  const required = await prepared(c, endingFlow("required"));
  const requiredWorker = { ...required, ...(await workerAtWork(required.world, required.input)) };

  // Act
  const refused = await requiredWorker.f.runtime.submit({
    arguments: { blockId: requiredWorker.blockId, to: "finished", exit: "Done", message: "  " },
  });

  // Assert
  expect(refused).toMatchObject({ code: "FEEDBACK_REQUIRED" });
});

it("the same Agent in a Flow without that wire is unaffected by a Required ending elsewhere", async (c) => {
  // Arrange
  const setup = await prepared(c, endingFlow("optional"));
  const fixture = { ...setup, ...(await workerAtWork(setup.world, setup.input)) };

  // Act
  const result = await fixture.f.runtime.submit({
    arguments: { blockId: fixture.blockId, to: "finished", exit: "Done" },
  });

  // Assert
  expect(result.code).toBe("ACCEPTED");
});
