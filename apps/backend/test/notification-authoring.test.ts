import { assert, expect, it } from "@effect/vitest";
import { fileBody, flowFile } from "./support/definition-import.ts";
import { assertOk, conditionDraft, readFlowAfterRestart } from "./support/domain-setup.ts";
import {
  connection,
  continuationStep,
  controlledExecution,
  notificationBlock,
  NOTIFICATION_OUTPUT,
} from "./support/scenarios.ts";

const notify = notificationBlock("notify", "Scope approved", "The spec is next.", { x: 600, y: 0 });

it("a Notification saves with its trimmed message, may end its branch and reads back after restart", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const saved = await draft.save({
    blocks: [draft.coder, { ...notify, message: "  The spec is next.\n" }],
    connections: [connection("coder", "done", "notify")],
  });
  assert(saved.ok);
  await draft.factory.close();

  // Act
  const recovered = await readFlowAfterRestart(draft.harness, draft.flowId);

  // Assert
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
  expect(saved.value.graph.blocks[1]).toStrictEqual(notify);
  expect(recovered).toStrictEqual(saved);
});

it("a Notification without a message saves as a draft that is not ready", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, { ...notify, message: "  " }],
    connections: [connection("coder", "done", "notify")],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.graph.blocks[1]).toMatchObject({ message: "" });
  expect(saved.value.readiness.issues).toStrictEqual([
    {
      code: "notification_message_required",
      path: "graph.blocks.1.message",
      message: "Write the message Scope approved shows.",
    },
  ]);
});

it("a Notification message longer than 500 characters is refused", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, { ...notify, message: "x".repeat(501) }],
    connections: [connection("coder", "done", "notify")],
  });

  // Assert
  assert(!saved.ok);
  expect(saved.error.issues).toStrictEqual([
    {
      code: "invalid_notification_message",
      path: "graph.blocks.1.message",
      message: "Enter a notification message up to 500 characters.",
    },
  ]);
});

it("a Notification cannot receive the Flow input, as it has no message to pass on yet", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);

  // Act
  const saved = await draft.save({ blocks: [notify], connections: [] }, ["notify"]);

  // Assert
  assert(!saved.ok);
  expect(saved.error.issues?.map((issue) => issue.path)).toStrictEqual([
    "graph.flowInput.targetBlockIds.0",
  ]);
});

it("a loop of only a Notification and a Continuation would notify forever and is not ready", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, notify, continuationStep("nudge", "Nudge", "Carry on.")],
    connections: [
      connection("coder", "done", "notify"),
      connection("notify", NOTIFICATION_OUTPUT, "nudge"),
      connection("nudge", "output", "notify"),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness.issues).toStrictEqual([
    {
      code: "notification_cycle",
      path: "graph.blocks.1",
      message:
        "Scope approved loops back to itself through only Continuations and Notifications (Scope approved → Nudge → Scope approved). Route the loop through an Agent, Human step or Wait.",
    },
  ]);
});

it("a Flow with a Notification exports at format version 8 and imports as a copy with its message", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const saved = await draft.save({
    blocks: [draft.coder, notify],
    connections: [connection("coder", "done", "notify")],
  });
  assert(saved.ok);
  const { document } = assertOk(await draft.factory.exportFlow(draft.flowId));

  // Act
  const committed = assertOk(
    await draft.factory.commitImport({
      requestId: "import-notification",
      document,
      selections: { "agent-1": controlledExecution() },
    }),
  );

  // Assert
  expect(document.formatVersion).toBe(8);
  const copy = assertOk(await draft.factory.getFlow(committed.flowId!));
  expect(copy.graph.blocks[1]).toStrictEqual(notify);
  expect(copy.readiness).toStrictEqual({ ready: true, issues: [] });
});

it("a version-7 Flow file holding a Notification is rejected at the block, as version 7 has no such kind", async (c) => {
  // Arrange
  const { factory } = await conditionDraft(c);
  const { flow, ...file } = flowFile({ formatVersion: 7 });
  const graph = { ...flow.graph, blocks: [...flow.graph.blocks, notify] };

  // Act
  const review = await factory.reviewImport(
    fileBody({ ...file, rootFlowKey: "root", flows: [{ ...flow, key: "root", graph }] }),
  );

  // Assert
  assert(!review.ok);
  expect(review.error.issues).toStrictEqual([
    {
      code: "invalid_block_kind",
      path: "flows.0.graph.blocks.2.kind",
      message:
        'Block "Scope approved": use an Agent, Human, Wait, Continuation, Condition, Subflow or Join block.',
    },
  ]);
});
