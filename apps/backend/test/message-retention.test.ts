import { DatabaseSync } from "node:sqlite";
import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { CONTINUATION_EXIT } from "@agent-easel/domain-validation";
import type { FlowGraphInput } from "@agent-easel/contracts";
import { prepared, preparedService } from "./support/prepared-runner.ts";
import { expectBlockInputs } from "./support/factory-mcp.ts";
import { promptOn, responseForwarded } from "./support/continuation.ts";
import { launchedBlockId } from "./support/run-worker.ts";
import { ending, subflowBlock, toEnding } from "./support/subflow.ts";
import {
  OTHERWISE,
  WAIT_MINUTES,
  WAIT_OUTPUT,
  agentBlock,
  allTurnsEnd,
  conditionBlock,
  connection,
  continuationStep,
  controlledExecution,
  correctionReviewFlow,
  flowInput,
  humanContinuationFlow,
  humanReviewFlow,
  humanStep,
  humanThenWaitFlow,
  observeFor,
  resultReleasedToHumanReview,
  resultReleasedToWait,
  resultReported,
  reviewConditionFlow,
  reviewWaitContinuationFlow,
  sentTurnBegins,
  waitBlock,
  waitContinuationFlow,
  workerAtWork,
} from "./support/scenarios.ts";
import type { ReadyFlowShape, ScenarioWorld } from "./support/scenarios.ts";

const MINUTE = 60_000;

async function createTestWorkerAgent(world: ScenarioWorld, name: string) {
  const created = await world.factory.createAgent({
    name,
    prompt: "Follow repository instructions.",
    execution: controlledExecution(world.t3.connection.environmentId),
    exits: [{ id: "done", name: "Done", description: "Completed", messageRequired: false }],
  });
  assert(created.ok);
  assert(created.value.execution !== null);
  return { ...created.value, execution: created.value.execution };
}

async function saveTestFlow(world: ScenarioWorld, name: string, graph: FlowGraphInput) {
  const draft = await world.factory.createFlow({ name });
  assert(draft.ok);
  const saved = await world.factory.updateFlow(draft.value.id, {
    name,
    expectedRevision: draft.value.revision,
    expectedProjectId: draft.value.projectId,
    graph,
  });
  assert(saved.ok);
  return saved.value;
}

const conditionContinuationFlow: ReadyFlowShape = async (world) => {
  const agent = await createTestWorkerAgent(world, "Condition continuation Agent");
  return {
    agent,
    flow: await saveTestFlow(world, "Condition before continuation", {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", agent.id),
        conditionBlock("gate", "Gate", [], { x: 400, y: 0 }),
        continuationStep("spec", "Spec", "Write the spec from what we agreed."),
      ],
      connections: [connection("worker", "done", "gate"), connection("gate", OTHERWISE, "spec")],
    }),
  };
};

const reviewConditionContinuationFlow: ReadyFlowShape = async (world) => {
  const agent = await createTestWorkerAgent(world, "Review condition continuation Agent");
  return {
    agent,
    flow: await saveTestFlow(world, "Review and condition before continuation", {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", agent.id),
        humanStep("review", "Review", { x: 200, y: 0 }),
        conditionBlock("gate", "Gate", [], { x: 400, y: 0 }),
        continuationStep("spec", "Spec", "Write the spec from what we agreed."),
      ],
      connections: [
        connection("worker", "done", "review"),
        connection("review", "approve", "gate"),
        connection("gate", OTHERWISE, "spec"),
      ],
    }),
  };
};

const terminalHumanFlow: ReadyFlowShape = async (world) => {
  const agent = await createTestWorkerAgent(world, "Terminal human Agent");
  return {
    agent,
    flow: await saveTestFlow(world, "Terminal human", {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", agent.id),
        humanStep("review", "Review", { x: 400, y: 0 }),
      ],
      connections: [connection("worker", "done", "review")],
    }),
  };
};

const passThroughHumanFlow: ReadyFlowShape = async (world) => {
  const agent = await createTestWorkerAgent(world, "Pass-through human Agent");
  return {
    agent,
    flow: await saveTestFlow(world, "Pass-through human", {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", agent.id),
        humanStep("review", "Review", { x: 200, y: 120 }),
        continuationStep("spec", "Spec", "Write the spec from what we agreed."),
        agentBlock("follow-up", "Follow-up", agent.id, { x: 640, y: 0 }),
      ],
      connections: [
        connection("worker", "done", "spec"),
        connection("worker", "done", "review"),
        connection("review", "approve", "spec"),
        connection("spec", CONTINUATION_EXIT.id, "follow-up"),
      ],
    }),
  };
};

const passThroughWaitFlow: ReadyFlowShape = async (world) => {
  const agent = await createTestWorkerAgent(world, "Pass-through wait Agent");
  return {
    agent,
    flow: await saveTestFlow(world, "Pass-through wait", {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", agent.id),
        humanStep("review", "Review", { x: 200, y: 120 }),
        waitBlock("pause", "Pause", { amount: WAIT_MINUTES, unit: "minutes" }, { x: 400, y: 120 }),
        continuationStep("spec", "Spec", "Write the spec from what we agreed."),
        agentBlock("follow-up", "Follow-up", agent.id, { x: 640, y: 0 }),
      ],
      connections: [
        connection("worker", "done", "spec"),
        connection("worker", "done", "review"),
        connection("review", "approve", "pause"),
        connection("pause", WAIT_OUTPUT, "spec"),
        connection("spec", CONTINUATION_EXIT.id, "follow-up"),
      ],
    }),
  };
};

const passThroughConditionFlow: ReadyFlowShape = async (world) => {
  const agent = await createTestWorkerAgent(world, "Pass-through condition Agent");
  return {
    agent,
    flow: await saveTestFlow(world, "Pass-through condition", {
      flowInput: flowInput("worker"),
      blocks: [
        agentBlock("worker", "Entry worker", agent.id),
        humanStep("review", "Review", { x: 200, y: 120 }),
        conditionBlock("gate", "Gate", [], { x: 400, y: 120 }),
        continuationStep("spec", "Spec", "Write the spec from what we agreed."),
        agentBlock("follow-up", "Follow-up", agent.id, { x: 640, y: 0 }),
      ],
      connections: [
        connection("worker", "done", "spec"),
        connection("worker", "done", "review"),
        connection("review", "approve", "gate"),
        connection("gate", OTHERWISE, "spec"),
        connection("spec", CONTINUATION_EXIT.id, "follow-up"),
      ],
    }),
  };
};

const subflowNoReturnHumanFlow: ReadyFlowShape = async (world) => {
  const created = await world.factory.createAgent({
    name: "Subflow inner Agent",
    prompt: "Follow repository instructions.",
    execution: controlledExecution(world.t3.connection.environmentId),
    exits: [
      { id: "done", name: "Done", description: "Completed", messageRequired: false },
      { id: "skip", name: "Skip", description: "No return", messageRequired: false },
    ],
  });
  assert(created.ok);
  assert(created.value.execution !== null);
  const agent = { ...created.value, execution: created.value.execution };
  const child = await saveTestFlow(world, "Inner human flow", {
    flowInput: flowInput("entry"),
    blocks: [
      agentBlock("entry", "Inner entry", agent.id, { x: 0, y: 0 }),
      humanStep("review", "Inner review", { x: 240, y: 0 }),
      agentBlock("inner", "Inner worker", agent.id, { x: 480, y: 0 }),
    ],
    connections: [
      connection("entry", "done", "review"),
      connection("review", "approve", "inner"),
      toEnding("inner", "done", "done"),
    ],
    finish: { position: { x: 720, y: 0 }, endings: [ending("done", "Done")] },
  });
  return {
    agent,
    flow: await saveTestFlow(world, "Outer subflow without return", {
      flowInput: flowInput("stage"),
      blocks: [subflowBlock("stage", "Stage", child.id)],
      connections: [],
    }),
  };
};

async function finishLaunchedBlock(
  world: ScenarioWorld,
  title: string,
  exit: string,
  message: string,
) {
  const launch = [...world.t3.threads.launches.values()].find((item) =>
    item.payload.title.includes(title),
  );
  assert(launch);
  const blockId = launchedBlockId(world.t3, title);
  await world.t3.threads.recordLaunchedThread(launch.reference.threadId);
  const reported = await world.factory.runtime.submit({
    arguments: { blockId, to: "finished", exit, message },
  });
  assert(reported.code === "ACCEPTED");
  world.t3.threads.endThreadRun(launch.reference.threadId, launch.reference.runId, "completed");
  return blockId;
}

function readStoredColumn(
  databasePath: string,
  table: "human_occurrences" | "wait_arrivals" | "condition_arrivals",
  column: "answer_message" | "message",
  id: string,
): string | null {
  using storage = new DatabaseSync(databasePath);
  const row = storage.prepare(`SELECT ${column} AS value FROM ${table} WHERE id=?`).get(id) as
    | { value: string | null }
    | undefined;
  assert(row !== undefined);
  return row.value;
}

it("Human answer -> Agent (first launch) stays readable across repeated reads and restart recovery", async (c) => {
  // Arrange
  const f = await prepared(c, humanReviewFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Ship with feature flag.",
      })
    ).ok,
  );
  await observeFor("observe parallel launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "parallel-block" && intent.state === "acknowledged",
    ),
  );

  // Assert
  const parallelBlockId = launchedBlockId(f.t3, "Parallel work");
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Ship with feature flag.",
  };
  await expectBlockInputs(c, f.f, parallelBlockId, "Human answer", expected);
  await expectBlockInputs(c, f.f, parallelBlockId, "Human answer", expected);
  await expectBlockInputs(c, f.f, worker.blockId, "first", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  });

  await f.f.close();
  const reopened = await f.h.open({ t3: f.t3 });
  await expectBlockInputs(c, reopened, parallelBlockId, "Human answer", expected);

  assert((await reopened.archiveRun(worker.runId)).ok);
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
  await expectBlockInputs(c, reopened, parallelBlockId, "Human answer", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  });
});

it("Human answer -> Agent (revisit) stays readable during the visit and clears when replaced", async (c) => {
  // Arrange
  const f = await prepared(c, correctionReviewFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const firstReview = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(firstReview.occurrence.id, {
        exitId: "request-changes",
        message: "Fix the typo in README.",
      })
    ).ok,
  );
  await observeFor("observe worker revisit", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) =>
        intent.blockId === "worker" && intent.kind === "send" && intent.state === "acknowledged",
    ),
  );
  await expectBlockInputs(c, f.f, worker.blockId, "Human answer", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Fix the typo in README.",
  });

  // Act
  const secondVisit = sentTurnBegins(f.world, worker);
  await resultReported(f.world, secondVisit, { message: "Fixed README typo." });
  allTurnsEnd(f.world, secondVisit);
  const secondRun = await observeFor(
    "observe second human review",
    f.world,
    worker.runId,
    (detail) =>
      detail.humanOccurrences.some(
        (occ) => occ.id !== firstReview.occurrence.id && occ.state === "pending",
      ),
  );
  const secondReview = secondRun.humanOccurrences.find(
    (occ) => occ.id !== firstReview.occurrence.id,
  );
  assert(secondReview);
  assert(
    (
      await f.f.answerHumanOccurrence(secondReview.id, {
        exitId: "request-changes",
        message: "Also update CHANGELOG.",
      })
    ).ok,
  );
  await observeFor(
    "observe third visit",
    f.world,
    worker.runId,
    (detail) =>
      detail.intents.filter(
        (intent) =>
          intent.blockId === "worker" && intent.kind === "send" && intent.state === "acknowledged",
      ).length === 2,
  );

  // Assert
  expect(
    readStoredColumn(
      f.h.databasePath,
      "human_occurrences",
      "answer_message",
      firstReview.occurrence.id,
    ),
  ).toBeNull();
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", secondReview.id),
  ).toBe("Also update CHANGELOG.");
  await expectBlockInputs(c, f.f, worker.blockId, "Human answer", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Also update CHANGELOG.",
  });
});

it("Human answer -> Continuation stays readable while sent and clears when forwarded", async (c) => {
  // Arrange
  const f = await prepared(c, humanContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Ship it without SMS login.",
      })
    ).ok,
  );
  await observeFor("observe continuation prompt", f.world, worker.runId, (detail) =>
    detail.intents.some((intent) => intent.blockId === "spec" && intent.state === "acknowledged"),
  );

  // Assert
  const prompt = promptOn(f.world, worker);
  await expectBlockInputs(c, f.f, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Ship it without SMS login.",
  });

  await responseForwarded(f.world, worker, prompt);
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
  await expectBlockInputs(c, f.f, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  });
});

it.effect(
  "Worker -> Wait -> Continuation preserves feedback while sent and clears when forwarded",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, waitContinuationFlow);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => resultReported(f.world, worker, { message: "Scope agreed." }));
      const waiting = yield* Effect.promise(() => resultReleasedToWait(f.world, worker));

      // Act
      yield* TestClock.adjust(WAIT_MINUTES * MINUTE);
      yield* Effect.promise(() =>
        observeFor("observe continuation prompt", f.world, worker.runId, (detail) =>
          detail.intents.some(
            (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
          ),
        ),
      );

      // Assert
      const prompt = promptOn(f.world, worker);
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, prompt.blockId, "continuation", {
          input: f.input.input,
          images: [],
          results: [],
          feedback: "Scope agreed.",
        }),
      );

      yield* Effect.promise(() => responseForwarded(f.world, worker, prompt));
      expect(
        readStoredColumn(f.h.databasePath, "wait_arrivals", "message", waiting.arrival.id),
      ).toBeNull();
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, prompt.blockId, "continuation", {
          input: f.input.input,
          images: [],
          results: [],
          feedback: null,
        }),
      );
    }),
);

it.effect(
  "Human -> Wait -> Continuation preserves feedback while sent and clears when forwarded",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, reviewWaitContinuationFlow);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => resultReported(f.world, worker));
      const review = yield* Effect.promise(() => resultReleasedToHumanReview(f.world, worker));
      const answered = yield* f.factory.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Spec it without SMS login.",
      });
      assert(answered.ok);
      const waiting = yield* Effect.promise(() => resultReleasedToWait(f.world, worker));

      // Act
      yield* TestClock.adjust(WAIT_MINUTES * MINUTE);
      yield* Effect.promise(() =>
        observeFor("observe continuation prompt", f.world, worker.runId, (detail) =>
          detail.intents.some(
            (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
          ),
        ),
      );

      // Assert
      expect(
        readStoredColumn(
          f.h.databasePath,
          "human_occurrences",
          "answer_message",
          review.occurrence.id,
        ),
      ).toBeNull();
      const prompt = promptOn(f.world, worker);
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, prompt.blockId, "continuation", {
          input: f.input.input,
          images: [],
          results: [],
          feedback: "Spec it without SMS login.",
        }),
      );

      yield* Effect.promise(() => responseForwarded(f.world, worker, prompt));
      expect(
        readStoredColumn(f.h.databasePath, "wait_arrivals", "message", waiting.arrival.id),
      ).toBeNull();
    }),
);

it("Worker -> Condition -> Continuation preserves feedback while sent and clears when forwarded", async (c) => {
  // Arrange
  const f = await prepared(c, conditionContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);

  // Act
  await resultReported(f.world, worker, { message: "Condition branch summary." });
  const sentRun = await observeFor("observe continuation prompt", f.world, worker.runId, (detail) =>
    detail.intents.some((intent) => intent.blockId === "spec" && intent.state === "acknowledged"),
  );

  // Assert
  const arrivalId = sentRun.intents.find((intent) => intent.blockId === "spec")?.conditionArrivalId;
  assert(arrivalId);
  const prompt = promptOn(f.world, worker);
  await expectBlockInputs(c, f.f, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Condition branch summary.",
  });

  await responseForwarded(f.world, worker, prompt);
  expect(readStoredColumn(f.h.databasePath, "condition_arrivals", "message", arrivalId)).toBeNull();
  await expectBlockInputs(c, f.f, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  });
});

it("Human -> Condition -> Continuation preserves feedback while sent and clears when forwarded", async (c) => {
  // Arrange
  const f = await prepared(c, reviewConditionContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Approved through gate.",
      })
    ).ok,
  );
  const sentRun = await observeFor("observe continuation prompt", f.world, worker.runId, (detail) =>
    detail.intents.some((intent) => intent.blockId === "spec" && intent.state === "acknowledged"),
  );

  // Assert
  const arrivalId = sentRun.intents.find((intent) => intent.blockId === "spec")?.conditionArrivalId;
  assert(arrivalId);
  const prompt = promptOn(f.world, worker);
  await expectBlockInputs(c, f.f, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Approved through gate.",
  });

  await responseForwarded(f.world, worker, prompt);
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
  expect(readStoredColumn(f.h.databasePath, "condition_arrivals", "message", arrivalId)).toBeNull();
});

it.effect("Human -> Wait -> Agent preserves feedback on factory_get_block", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* preparedService(c, humanThenWaitFlow);
    const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
    yield* Effect.promise(() => resultReported(f.world, worker));
    const review = yield* Effect.promise(() => resultReleasedToHumanReview(f.world, worker));
    const answered = yield* f.factory.answerHumanOccurrence(review.occurrence.id, {
      exitId: "approve",
      message: "Deploy after cool down.",
    });
    assert(answered.ok);
    yield* Effect.promise(() => resultReleasedToWait(f.world, worker));

    // Act
    yield* TestClock.adjust(WAIT_MINUTES * MINUTE);
    yield* Effect.promise(() =>
      observeFor("observe follow-up launch", f.world, worker.runId, (detail) =>
        detail.intents.some(
          (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
        ),
      ),
    );

    // Assert
    yield* Effect.promise(() =>
      expectBlockInputs(c, f.world.factory, launchedBlockId(f.t3, "Follow-up"), "Wait", {
        input: f.input.input,
        images: [],
        results: [],
        feedback: "Deploy after cool down.",
      }),
    );
  }),
);

it("Human -> Condition -> Agent preserves feedback on factory_get_block", async (c) => {
  // Arrange
  const f = await prepared(c, reviewConditionFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Approved via condition.",
      })
    ).ok,
  );
  await observeFor("observe follow-up launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
    ),
  );

  // Assert
  await expectBlockInputs(c, f.f, launchedBlockId(f.t3, "Follow-up"), "Condition", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Approved via condition.",
  });
});

it("historical missing Human answer bodies return null safely without inventing content", async (c) => {
  // Arrange
  const f = await prepared(c, humanReviewFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Historical body.",
      })
    ).ok,
  );
  await observeFor("observe parallel launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "parallel-block" && intent.state === "acknowledged",
    ),
  );

  // Act
  using storage = new DatabaseSync(f.h.databasePath);
  const cleared = storage
    .prepare("UPDATE human_occurrences SET answer_message=NULL WHERE id=?")
    .run(review.occurrence.id);
  assert(cleared.changes === 1);

  // Assert
  await expectBlockInputs(c, f.f, launchedBlockId(f.t3, "Parallel work"), "Human answer", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  });
});

it("terminal Human answers without recipients clear answer_message immediately", async (c) => {
  // Arrange
  const f = await prepared(c, terminalHumanFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "No downstream recipient.",
      })
    ).ok,
  );

  // Assert
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
});

it("pre-upgrade pending Human handoff preserves answer on recovery delivery to Agent", async (c) => {
  // Arrange
  const f = await prepared(c, humanReviewFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Preserved across upgrade to Agent.",
      })
    ).ok,
  );
  using storage = new DatabaseSync(f.h.databasePath);
  const pending = storage
    .prepare(
      "SELECT COUNT(*) AS count FROM operation_intents WHERE occurrence_id=? AND kind='handoff' AND state='pending'",
    )
    .get(review.occurrence.id) as { count: number };
  assert(pending.count === 1);
  assert(
    storage
      .prepare("UPDATE human_occurrences SET answer_message=NULL WHERE id=?")
      .run(review.occurrence.id).changes === 1,
  );

  // Act
  await f.f.close();
  const restarted = await f.h.open({ t3: f.t3 });
  await observeFor(
    "observe recovered parallel launch",
    { ...f.world, factory: restarted },
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) => intent.blockId === "parallel-block" && intent.state === "acknowledged",
      ),
  );

  // Assert
  const parallelBlockId = launchedBlockId(f.t3, "Parallel work");
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Preserved across upgrade to Agent.",
  };
  await expectBlockInputs(c, restarted, parallelBlockId, "Human answer", expected);
  await expectBlockInputs(c, restarted, parallelBlockId, "Human answer", expected);
});

it("pre-upgrade pending Human handoff preserves answer on recovery delivery to Continuation", async (c) => {
  // Arrange
  const f = await prepared(c, humanContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
        message: "Preserved across upgrade to Continuation.",
      })
    ).ok,
  );
  using storage = new DatabaseSync(f.h.databasePath);
  const pending = storage
    .prepare(
      "SELECT COUNT(*) AS count FROM operation_intents WHERE occurrence_id=? AND kind='handoff' AND state='pending'",
    )
    .get(review.occurrence.id) as { count: number };
  assert(pending.count === 1);
  assert(
    storage
      .prepare("UPDATE human_occurrences SET answer_message=NULL WHERE id=?")
      .run(review.occurrence.id).changes === 1,
  );

  // Act
  await f.f.close();
  const restarted = await f.h.open({ t3: f.t3 });
  const restartedWorld = { ...f.world, factory: restarted };
  await observeFor(
    "observe recovered continuation prompt",
    restartedWorld,
    worker.runId,
    (detail) =>
      detail.intents.some((intent) => intent.blockId === "spec" && intent.state === "acknowledged"),
  );

  // Assert
  const prompt = promptOn(restartedWorld, worker);
  await expectBlockInputs(c, restarted, prompt.blockId, "continuation", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Preserved across upgrade to Continuation.",
  });
  await responseForwarded(restartedWorld, worker, prompt);
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
});

it("Human answer passing through a used Continuation stays readable on active recipient Agent", async (c) => {
  // Arrange
  const f = await prepared(c, passThroughHumanFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const ready = await observeFor(
    "observe prompt and human waiting",
    f.world,
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
      ) && detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
  );
  const reviewId = ready.humanOccurrences.find((occurrence) => occurrence.state === "pending")?.id;
  assert(reviewId);
  const prompt = promptOn(f.world, worker);
  await responseForwarded(f.world, worker, prompt);
  await observeFor("observe initial follow-up launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
    ),
  );
  const followUpBlockId = await finishLaunchedBlock(
    f.world,
    "Follow-up",
    "done",
    "First pass done.",
  );

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(reviewId, {
        exitId: "approve",
        message: "Passed through used Continuation.",
      })
    ).ok,
  );
  await observeFor(
    "observe pass-through revisit acknowledged",
    f.world,
    worker.runId,
    (detail) =>
      detail.activations.some(
        (activation) => activation.blockId === "follow-up" && activation.cause.startsWith("pass:"),
      ) &&
      detail.intents.filter(
        (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
      ).length === 2,
  );

  // Assert
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Passed through used Continuation.",
  };
  await expectBlockInputs(c, f.f, followUpBlockId, "feedback", expected);
  await expectBlockInputs(c, f.f, followUpBlockId, "feedback", expected);

  assert((await f.f.archiveRun(worker.runId)).ok);
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", reviewId),
  ).toBeNull();
});

it.effect(
  "Wait message passing through a used Continuation stays readable on active recipient Agent",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, passThroughWaitFlow);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => resultReported(f.world, worker));
      const ready = yield* Effect.promise(() =>
        observeFor(
          "observe prompt and human waiting",
          f.world,
          worker.runId,
          (detail) =>
            detail.intents.some(
              (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
            ) && detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
        ),
      );
      const reviewId = ready.humanOccurrences.find(
        (occurrence) => occurrence.state === "pending",
      )?.id;
      assert(reviewId);
      const prompt = promptOn(f.world, worker);
      yield* Effect.promise(() => responseForwarded(f.world, worker, prompt));
      yield* Effect.promise(() =>
        observeFor("observe initial follow-up launch", f.world, worker.runId, (detail) =>
          detail.intents.some(
            (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
          ),
        ),
      );
      const followUpBlockId = yield* Effect.promise(() =>
        finishLaunchedBlock(f.world, "Follow-up", "done", "First pass done."),
      );
      const answered = yield* f.factory.answerHumanOccurrence(reviewId, {
        exitId: "approve",
        message: "Wait message via pass-through.",
      });
      assert(answered.ok);
      yield* Effect.promise(() => resultReleasedToWait(f.world, worker));

      // Act
      yield* TestClock.adjust(WAIT_MINUTES * MINUTE);
      const passed = yield* Effect.promise(() =>
        observeFor(
          "observe wait pass-through revisit",
          f.world,
          worker.runId,
          (detail) =>
            detail.activations.some(
              (activation) =>
                activation.blockId === "follow-up" && activation.cause.startsWith("pass:"),
            ) &&
            detail.intents.filter(
              (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
            ).length === 2,
        ),
      );

      // Assert
      const waitArrivalId = passed.waitArrivals[0]?.id;
      assert(waitArrivalId);
      const expected = {
        input: f.input.input,
        images: [],
        results: [],
        feedback: "Wait message via pass-through.",
      };
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, followUpBlockId, "feedback", expected),
      );
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, followUpBlockId, "feedback", expected),
      );
      const archived = yield* f.factory.archiveRun(worker.runId);
      assert(archived.ok);
      expect(
        readStoredColumn(f.h.databasePath, "wait_arrivals", "message", waitArrivalId),
      ).toBeNull();
    }),
);

it("Condition message passing through a used Continuation stays readable on active recipient Agent", async (c) => {
  // Arrange
  const f = await prepared(c, passThroughConditionFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const ready = await observeFor(
    "observe prompt and human waiting",
    f.world,
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
      ) && detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
  );
  const reviewId = ready.humanOccurrences.find((occurrence) => occurrence.state === "pending")?.id;
  assert(reviewId);
  const prompt = promptOn(f.world, worker);
  await responseForwarded(f.world, worker, prompt);
  await observeFor("observe initial follow-up launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
    ),
  );
  const followUpBlockId = await finishLaunchedBlock(
    f.world,
    "Follow-up",
    "done",
    "First pass done.",
  );

  // Act
  assert(
    (
      await f.f.answerHumanOccurrence(reviewId, {
        exitId: "approve",
        message: "Condition message via pass-through.",
      })
    ).ok,
  );
  const passed = await observeFor(
    "observe condition pass-through revisit",
    f.world,
    worker.runId,
    (detail) =>
      detail.activations.some(
        (activation) => activation.blockId === "follow-up" && activation.cause.startsWith("pass:"),
      ) &&
      detail.intents.filter(
        (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
      ).length === 2,
  );

  // Assert
  const conditionArrivalId = passed.intents.find(
    (intent) => intent.blockId === "spec" && intent.conditionArrivalId !== null,
  )?.conditionArrivalId;
  assert(conditionArrivalId);
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Condition message via pass-through.",
  };
  await expectBlockInputs(c, f.f, followUpBlockId, "feedback", expected);
  await expectBlockInputs(c, f.f, followUpBlockId, "feedback", expected);

  assert((await f.f.archiveRun(worker.runId)).ok);
  expect(
    readStoredColumn(f.h.databasePath, "condition_arrivals", "message", conditionArrivalId),
  ).toBeNull();
});

it("Subflow completion without a return clears spent Human answer immediately", async (c) => {
  // Arrange
  const f = await prepared(c, subflowNoReturnHumanFlow);
  const started = await f.f.startRun(f.input);
  assert(started.ok);
  const runId = started.value.id;
  await observeFor("observe inner entry launched", f.world, runId, (detail) =>
    detail.blocks.some((block) => block.name === "Inner entry" && block.threadId !== null),
  );
  await finishLaunchedBlock(f.world, "Inner entry", "done", "Entry done.");
  const waiting = await observeFor("observe inner human waiting", f.world, runId, (detail) =>
    detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
  );
  const reviewId = waiting.humanOccurrences.find(
    (occurrence) => occurrence.state === "pending",
  )?.id;
  assert(reviewId);
  assert(
    (
      await f.f.answerHumanOccurrence(reviewId, {
        exitId: "approve",
        message: "Inner subflow answer.",
      })
    ).ok,
  );
  await observeFor("observe inner worker launched", f.world, runId, (detail) =>
    detail.blocks.some((block) => block.name === "Inner worker" && block.threadId !== null),
  );
  const innerBlockId = launchedBlockId(f.t3, "Inner worker");
  await expectBlockInputs(c, f.f, innerBlockId, "Human answer", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Inner subflow answer.",
  });

  // Act
  await finishLaunchedBlock(f.world, "Inner worker", "skip", "Inner skipped.");
  await observeFor(
    "observe subflow nothing-returned",
    f.world,
    runId,
    (detail) =>
      detail.subflows?.some(
        (placement) => placement.defaultInvocation?.state === "nothing-returned",
      ) ?? false,
  );

  // Assert
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", reviewId),
  ).toBeNull();
  await expectBlockInputs(c, f.f, innerBlockId, "Human answer", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  });
});

it("pre-upgrade pending pass-through handoff preserves Human answer on recovery delivery", async (c) => {
  // Arrange
  const f = await prepared(c, passThroughHumanFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const ready = await observeFor(
    "observe prompt and human waiting",
    f.world,
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
      ) && detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
  );
  const reviewId = ready.humanOccurrences.find((occurrence) => occurrence.state === "pending")?.id;
  assert(reviewId);
  const prompt = promptOn(f.world, worker);
  await responseForwarded(f.world, worker, prompt);
  await observeFor("observe initial follow-up launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
    ),
  );
  assert(
    (
      await f.f.answerHumanOccurrence(reviewId, {
        exitId: "approve",
        message: "Pass-through answer across upgrade.",
      })
    ).ok,
  );
  await observeFor("observe pending pass-through handoff", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) =>
        intent.blockId === "follow-up" && intent.kind === "handoff" && intent.state === "pending",
    ),
  );
  using storage = new DatabaseSync(f.h.databasePath);
  const pendingPass = storage
    .prepare(
      "SELECT COUNT(*) AS count FROM operation_intents WHERE run_id=? AND block_id='follow-up' AND kind='handoff' AND state='pending' AND cause LIKE 'pass:%'",
    )
    .get(worker.runId) as { count: number };
  assert(pendingPass.count === 1);
  assert(
    storage.prepare("UPDATE human_occurrences SET answer_message=NULL WHERE id=?").run(reviewId)
      .changes === 1,
  );

  // Act
  await f.f.close();
  const restarted = await f.h.open({ t3: f.t3 });
  const restartedWorld = { ...f.world, factory: restarted };
  const followUpBlockId = await finishLaunchedBlock(
    restartedWorld,
    "Follow-up",
    "done",
    "First pass done.",
  );
  await observeFor(
    "observe recovered pass-through revisit",
    restartedWorld,
    worker.runId,
    (detail) =>
      detail.activations.some(
        (activation) => activation.blockId === "follow-up" && activation.cause.startsWith("pass:"),
      ) &&
      detail.intents.filter(
        (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
      ).length === 2,
  );

  // Assert
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Pass-through answer across upgrade.",
  };
  await expectBlockInputs(c, restarted, followUpBlockId, "feedback", expected);
  await expectBlockInputs(c, restarted, followUpBlockId, "feedback", expected);

  assert((await restarted.archiveRun(worker.runId)).ok);
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", reviewId),
  ).toBeNull();
});

it.effect(
  "pre-upgrade pending pass-through handoff preserves cleared Wait message on recovery delivery",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* preparedService(c, passThroughWaitFlow);
      const worker = yield* Effect.promise(() => workerAtWork(f.world, f.input));
      yield* Effect.promise(() => resultReported(f.world, worker));
      const ready = yield* Effect.promise(() =>
        observeFor(
          "observe prompt and human waiting",
          f.world,
          worker.runId,
          (detail) =>
            detail.intents.some(
              (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
            ) && detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
        ),
      );
      const reviewId = ready.humanOccurrences.find(
        (occurrence) => occurrence.state === "pending",
      )?.id;
      assert(reviewId);
      const prompt = promptOn(f.world, worker);
      yield* Effect.promise(() => responseForwarded(f.world, worker, prompt));
      yield* Effect.promise(() =>
        observeFor("observe initial follow-up launch", f.world, worker.runId, (detail) =>
          detail.intents.some(
            (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
          ),
        ),
      );
      const answered = yield* f.factory.answerHumanOccurrence(reviewId, {
        exitId: "approve",
        message: "Wait pass-through across upgrade.",
      });
      assert(answered.ok);
      yield* Effect.promise(() => resultReleasedToWait(f.world, worker));
      yield* TestClock.adjust(WAIT_MINUTES * MINUTE);
      const pending = yield* Effect.promise(() =>
        observeFor("observe pending wait pass-through handoff", f.world, worker.runId, (detail) =>
          detail.intents.some(
            (intent) =>
              intent.blockId === "follow-up" &&
              intent.kind === "handoff" &&
              intent.state === "pending",
          ),
        ),
      );
      const waitArrivalId = pending.waitArrivals[0]?.id;
      assert(waitArrivalId);
      using storage = new DatabaseSync(f.h.databasePath);
      assert(
        storage.prepare("UPDATE wait_arrivals SET message=NULL WHERE id=?").run(waitArrivalId)
          .changes === 1,
      );

      // Act
      const followUpBlockId = yield* Effect.promise(() =>
        finishLaunchedBlock(f.world, "Follow-up", "done", "First pass done."),
      );
      yield* Effect.promise(() =>
        observeFor(
          "observe recovered wait pass-through revisit",
          f.world,
          worker.runId,
          (detail) =>
            detail.activations.some(
              (activation) =>
                activation.blockId === "follow-up" && activation.cause.startsWith("pass:"),
            ) &&
            detail.intents.filter(
              (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
            ).length === 2,
        ),
      );

      // Assert
      const expected = {
        input: f.input.input,
        images: [],
        results: [],
        feedback: "Wait pass-through across upgrade.",
      };
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, followUpBlockId, "feedback", expected),
      );
      yield* Effect.promise(() =>
        expectBlockInputs(c, f.world.factory, followUpBlockId, "feedback", expected),
      );
      const archived = yield* f.factory.archiveRun(worker.runId);
      assert(archived.ok);
      expect(
        readStoredColumn(f.h.databasePath, "wait_arrivals", "message", waitArrivalId),
      ).toBeNull();
    }),
);

it("omitted Human answer message stays null through Agent delivery and pending-handoff recovery", async (c) => {
  // Arrange
  const f = await prepared(c, humanReviewFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
      })
    ).ok,
  );
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();

  // Act
  await f.f.close();
  const restarted = await f.h.open({ t3: f.t3 });
  await observeFor(
    "observe recovered parallel launch without message",
    { ...f.world, factory: restarted },
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) => intent.blockId === "parallel-block" && intent.state === "acknowledged",
      ),
  );

  // Assert
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
  const parallelBlockId = launchedBlockId(f.t3, "Parallel work");
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  };
  await expectBlockInputs(c, restarted, parallelBlockId, "Human answer", expected);
  await expectBlockInputs(c, restarted, parallelBlockId, "Human answer", expected);
});

it("omitted Human answer message stays null through Continuation delivery and pending-handoff recovery", async (c) => {
  // Arrange
  const f = await prepared(c, humanContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);
  assert(
    (
      await f.f.answerHumanOccurrence(review.occurrence.id, {
        exitId: "approve",
      })
    ).ok,
  );
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();

  // Act
  await f.f.close();
  const restarted = await f.h.open({ t3: f.t3 });
  const restartedWorld = { ...f.world, factory: restarted };
  await observeFor(
    "observe recovered continuation prompt without message",
    restartedWorld,
    worker.runId,
    (detail) =>
      detail.intents.some((intent) => intent.blockId === "spec" && intent.state === "acknowledged"),
  );

  // Assert
  expect(
    readStoredColumn(f.h.databasePath, "human_occurrences", "answer_message", review.occurrence.id),
  ).toBeNull();
  const prompt = promptOn(restartedWorld, worker);
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: null,
  };
  await expectBlockInputs(c, restarted, prompt.blockId, "continuation", expected);
  await expectBlockInputs(c, restarted, prompt.blockId, "continuation", expected);
});

it("pre-upgrade pending pass-through handoff preserves empty Condition message on recovery delivery", async (c) => {
  // Arrange
  const f = await prepared(c, passThroughConditionFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const ready = await observeFor(
    "observe prompt and human waiting",
    f.world,
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) => intent.blockId === "spec" && intent.state === "acknowledged",
      ) && detail.humanOccurrences.some((occurrence) => occurrence.state === "pending"),
  );
  const reviewId = ready.humanOccurrences.find((occurrence) => occurrence.state === "pending")?.id;
  assert(reviewId);
  const prompt = promptOn(f.world, worker);
  await responseForwarded(f.world, worker, prompt);
  await observeFor("observe initial follow-up launch", f.world, worker.runId, (detail) =>
    detail.intents.some(
      (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
    ),
  );
  assert(
    (
      await f.f.answerHumanOccurrence(reviewId, {
        exitId: "approve",
      })
    ).ok,
  );
  const pending = await observeFor(
    "observe pending empty condition pass-through handoff",
    f.world,
    worker.runId,
    (detail) =>
      detail.intents.some(
        (intent) =>
          intent.blockId === "follow-up" && intent.kind === "handoff" && intent.state === "pending",
      ),
  );
  const conditionArrivalId = pending.intents.find(
    (intent) => intent.blockId === "spec" && intent.conditionArrivalId !== null,
  )?.conditionArrivalId;
  assert(conditionArrivalId);
  using storage = new DatabaseSync(f.h.databasePath);
  assert(
    storage.prepare("UPDATE condition_arrivals SET message=NULL WHERE id=?").run(conditionArrivalId)
      .changes === 1,
  );

  // Act
  await f.f.close();
  const restarted = await f.h.open({ t3: f.t3 });
  const restartedWorld = { ...f.world, factory: restarted };
  const followUpBlockId = await finishLaunchedBlock(
    restartedWorld,
    "Follow-up",
    "done",
    "First pass done.",
  );
  await observeFor(
    "observe recovered empty condition pass-through revisit",
    restartedWorld,
    worker.runId,
    (detail) =>
      detail.activations.some(
        (activation) => activation.blockId === "follow-up" && activation.cause.startsWith("pass:"),
      ) &&
      detail.intents.filter(
        (intent) => intent.blockId === "follow-up" && intent.state === "acknowledged",
      ).length === 2,
  );

  // Assert
  const expected = {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "",
  };
  await expectBlockInputs(c, restarted, followUpBlockId, "feedback", expected);
  await expectBlockInputs(c, restarted, followUpBlockId, "feedback", expected);

  assert((await restarted.archiveRun(worker.runId)).ok);
  expect(
    readStoredColumn(f.h.databasePath, "condition_arrivals", "message", conditionArrivalId),
  ).toBeNull();
});
