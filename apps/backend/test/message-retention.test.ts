import { DatabaseSync } from "node:sqlite";
import { assert, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { FlowGraphInput } from "@agent-easel/contracts";
import { prepared, preparedService } from "./support/prepared-runner.ts";
import { expectBlockInputs } from "./support/factory-mcp.ts";
import { promptOn, responseForwarded } from "./support/continuation.ts";
import { launchedBlockId } from "./support/run-worker.ts";
import {
  OTHERWISE,
  WAIT_MINUTES,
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
