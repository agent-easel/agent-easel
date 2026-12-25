import { assert, expect, it } from "@effect/vitest";
import type { RunDetail } from "@agent-easel/contracts";
import type { AgentEasel } from "../src/index.ts";
import { promptSent } from "./support/continuation.ts";
import { assertOk } from "./support/domain-setup.ts";
import { expectBlockInputs } from "./support/factory-mcp.ts";
import { prepared } from "./support/prepared-runner.ts";
import { launchedBlockId } from "./support/run-worker.ts";
import {
  agentBlock,
  connection,
  endingReached,
  flowInput,
  loopNotificationFlow,
  notificationBlock,
  notificationEndingFlow,
  notificationFlow,
  NOTIFICATION_OUTPUT,
  observeFor,
  resultReleasedToHumanReview,
  resultReported,
  reviewApproved,
  reviewNotificationContinuationFlow,
  sentTurnBegins,
  terminalNotificationFlow,
  workerAtWork,
} from "./support/scenarios.ts";
import { namedWorkerLaunched } from "./support/step-strip.ts";
import { doneFlow, ending, savedFlow, subflowBlock, toEnding } from "./support/subflow.ts";

const sentEvents = (run: RunDetail) =>
  run.events.filter((event) => event.kind === "notification-sent");

const notificationsOf = async (factory: Pick<AgentEasel, "listRunNavigation">, runId: string) =>
  assertOk(await factory.listRunNavigation()).find((row) => row.id === runId)?.notifications;

it("a result reaching a Notification sends its message to clients and reaches the next Block unchanged", async (c) => {
  // Arrange
  const f = await prepared(c, notificationFlow);
  const worker = await workerAtWork(f.world, f.input);
  const before = await notificationsOf(f.f, worker.runId);

  // Act
  await resultReported(f.world, worker, { message: "Scope agreed." });
  await namedWorkerLaunched(f.world, worker.runId, "Follow-up");
  const run = assertOk(await f.f.getRun(worker.runId));

  // Assert
  const sent = sentEvents(run);
  expect(before).toStrictEqual([]);
  expect(sent.map((event) => event.blockId)).toStrictEqual(["notify"]);
  expect(await notificationsOf(f.f, worker.runId)).toStrictEqual([
    {
      blockId: "notify",
      blockName: "Scope approved",
      message: "The spec is next.",
      sentAt: sent[0]!.observedAt,
    },
  ]);
  expect(run.blocks.find((block) => block.blockId === "notify")).toMatchObject({
    state: "finished",
    threadId: null,
  });
  expect(f.t3.threads.launches.size).toBe(2);
  await expectBlockInputs(c, f.f, launchedBlockId(f.t3, "Follow-up"), "feedback", {
    input: f.input.input,
    images: [],
    results: [],
    feedback: "Scope agreed.",
  });
});

it("a Notification that ends its branch lets the Run settle by itself and stays readable", async (c) => {
  // Arrange
  const f = await prepared(c, terminalNotificationFlow);
  const worker = await workerAtWork(f.world, f.input);

  // Act
  await resultReported(f.world, worker);
  const run = await observeFor(
    "observe the settled Run",
    f.world,
    worker.runId,
    (detail) => detail.lifecycle === "settled",
  );

  // Assert
  expect(sentEvents(run)).toHaveLength(1);
  expect(await notificationsOf(f.f, worker.runId)).toMatchObject([
    { blockId: "notify", message: "The spec is next." },
  ]);
});

it("a Notification a loop visits again is listed once, with the time of its latest message", async (c) => {
  // Arrange
  const f = await prepared(c, loopNotificationFlow);
  const worker = await workerAtWork(f.world, f.input);
  f.t3.threads.busyAgainOnSend(worker.threadId);
  await resultReported(f.world, worker);
  await observeFor(
    "observe the revisit",
    f.world,
    worker.runId,
    (detail) => detail.activations.length === 2 && sentEvents(detail).length === 1,
  );
  const [first] = (await notificationsOf(f.f, worker.runId))!;

  // Act
  await resultReported(f.world, sentTurnBegins(f.world, worker), { message: "Second scope." });
  const run = await observeFor(
    "observe the second notification",
    f.world,
    worker.runId,
    (detail) => sentEvents(detail).length === 2,
  );

  // Assert
  const latest = await notificationsOf(f.f, worker.runId);
  expect(latest).toStrictEqual([{ ...first, sentAt: sentEvents(run)[1]!.observedAt }]);
  assert(latest![0]!.sentAt > first!.sentAt);
});

it("a Notification wired to an ending leaves the result to the Block that wrote it", async (c) => {
  // Arrange
  const f = await prepared(c, notificationEndingFlow);
  const worker = await workerAtWork(f.world, f.input);

  // Act
  await resultReported(f.world, worker, { message: "Merged as abc123." });
  const run = await endingReached(f.world, worker.runId);

  // Assert
  expect(run.result).toMatchObject({
    endingId: "shipped",
    output: "Merged as abc123.",
    sourceBlockId: "notify",
    authorBlockId: "worker",
  });
});

it("an approval passing a Notification still reaches the Continuation as the Human step's reply", async (c) => {
  // Arrange
  const f = await prepared(c, reviewNotificationContinuationFlow);
  const worker = await workerAtWork(f.world, f.input);
  await resultReported(f.world, worker);
  const review = await resultReleasedToHumanReview(f.world, worker);

  // Act
  await reviewApproved(f.world, review, "Ship it without SMS login.");
  const prompt = await promptSent(f.world, worker);

  // Assert
  expect(prompt.message).toContain(
    'Write the spec from what we agreed.\n\nReply from the Human step "Review" (Approve):\nShip it without SMS login.',
  );
});

it("a Notification inside nested Subflows names itself and opens the outermost Subflow Block", async (c) => {
  // Arrange
  const { f, world, input, agent } = await prepared(c);
  const leaf = await savedFlow(f, {
    name: "Leaf",
    graph: {
      flowInput: flowInput("work"),
      blocks: [
        agentBlock("work", "Work", agent.id),
        notificationBlock("checked", "Checks passed", "Ready to merge."),
      ],
      connections: [
        connection("work", "done", "checked"),
        toEnding("checked", NOTIFICATION_OUTPUT, "done"),
      ],
      finish: { position: { x: 400, y: 0 }, endings: [ending("done", "Done")] },
    },
  });
  const middle = await doneFlow(f, "Middle", subflowBlock("review-stage", "Review stage", leaf.id));
  const outer = await doneFlow(f, "Outer", subflowBlock("outer", "Outer stage", middle.id));
  const runId = assertOk(await f.startRun({ ...input, flowId: outer.id })).id;
  const worker = await namedWorkerLaunched(world, runId, "Work");

  // Act
  await resultReported(world, worker, { message: "All checks passed." });
  const run = await observeFor(
    "observe the settled Run",
    world,
    runId,
    (detail) => detail.lifecycle === "settled",
  );

  // Assert
  expect(run.result?.output).toBe("All checks passed.");
  expect(await notificationsOf(f, runId)).toMatchObject([
    { blockId: "outer", blockName: "Checks passed", message: "Ready to merge." },
  ]);
});

it("the next worker reads a Subflow's result a Notification passed on", async (c) => {
  // Arrange
  const { f, t3, world, input, agent } = await prepared(c);
  const leaf = await doneFlow(f, "Leaf", agentBlock("work", "Work", agent.id));
  const outer = await savedFlow(f, {
    name: "Outer",
    graph: {
      flowInput: flowInput("stage"),
      blocks: [
        subflowBlock("stage", "Stage", leaf.id),
        notificationBlock("notify", "Stage finished", "The stage is over."),
        agentBlock("follow-up", "Follow-up", agent.id),
      ],
      connections: [
        connection("stage", "done", "notify"),
        connection("notify", NOTIFICATION_OUTPUT, "follow-up"),
      ],
    },
  });
  const runId = assertOk(await f.startRun({ ...input, flowId: outer.id })).id;
  const worker = await namedWorkerLaunched(world, runId, "Work");

  // Act
  await resultReported(world, worker, { message: "Stage result." });
  await namedWorkerLaunched(world, runId, "Follow-up");

  // Assert
  await expectBlockInputs(c, f, launchedBlockId(t3, "Follow-up"), "feedback", {
    input: input.input,
    images: [],
    results: [],
    feedback: "Stage result.",
  });
});
