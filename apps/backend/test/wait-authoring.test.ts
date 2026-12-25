import { assert, expect, it } from "@effect/vitest";
import { readFlowAfterRestart, waitDraft } from "./support/domain-setup.ts";

it("a one-minute Wait between an Agent and a Human step saves ready and reads back after restart", async (c) => {
  // Arrange
  const draft = await waitDraft(c);
  const saved = await draft.save(draft.pause({ amount: 1, unit: "minutes" }));
  assert(saved.ok);
  await draft.factory.close();

  // Act
  const recovered = await readFlowAfterRestart(draft.harness, draft.flowId);

  // Assert
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
  expect(saved.value.graph.blocks[1]).toStrictEqual({
    id: "pause",
    kind: "wait",
    name: "Cool down",
    duration: { amount: 1, unit: "minutes" },
    position: { x: 400, y: 0 },
  });
  expect(recovered).toStrictEqual(saved);
});

it("a Wait of 168 hours is ready, as 7 days is", async (c) => {
  // Arrange
  const draft = await waitDraft(c);

  // Act
  const saved = await draft.save(draft.pause({ amount: 168, unit: "hours" }));

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness.ready).toBe(true);
});

it("a Wait one minute longer than 7 days saves but cannot run", async (c) => {
  // Arrange
  const draft = await waitDraft(c);

  // Act
  const saved = await draft.save(draft.pause({ amount: 10_081, unit: "minutes" }));

  // Assert
  assert(saved.ok);
  expect(saved.value.revision).toBe(2);
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["wait_duration_range", "graph.blocks.1.duration"],
  ]);
});

it("a Wait without a duration saves but cannot run", async (c) => {
  // Arrange
  const draft = await waitDraft(c);

  // Act
  const saved = await draft.save(draft.pause(null));

  // Assert
  assert(saved.ok);
  expect(saved.value.graph.blocks[1]).toMatchObject({ kind: "wait", duration: null });
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["wait_duration_required", "graph.blocks.1.duration"],
  ]);
});

it("a Wait of 1.5 hours is ready and reads back unchanged after restart", async (c) => {
  // Arrange
  const draft = await waitDraft(c);
  const saved = await draft.save(draft.pause({ amount: 1.5, unit: "hours" }));
  assert(saved.ok);
  await draft.factory.close();

  // Act
  const recovered = await readFlowAfterRestart(draft.harness, draft.flowId);

  // Assert
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
  expect(saved.value.graph.blocks[1]).toMatchObject({ duration: { amount: 1.5, unit: "hours" } });
  expect(recovered).toStrictEqual(saved);
});

it("a negative Wait amount saves but cannot run", async (c) => {
  // Arrange
  const draft = await waitDraft(c);

  // Act
  const saved = await draft.save(draft.pause({ amount: -5, unit: "minutes" }));

  // Assert
  assert(saved.ok);
  expect(saved.value.graph.blocks[1]).toMatchObject({ duration: { amount: -5, unit: "minutes" } });
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["wait_duration_range", "graph.blocks.1.duration"],
  ]);
});

it("a Wait amount that is not a number is rejected and appends no revision", async (c) => {
  // Arrange
  const draft = await waitDraft(c);
  const text = { amount: "90", unit: "minutes" } as unknown as { amount: number; unit: "minutes" };

  // Act
  const result = await draft.save(draft.pause(text));

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["invalid_wait_duration", "graph.blocks.1.duration"],
  ]);
  const flow = await draft.factory.getFlow(draft.flowId);
  assert(flow.ok);
  expect(flow.value.revision).toBe(1);
});

it("a Wait in weeks is rejected as an unknown unit", async (c) => {
  // Arrange
  const draft = await waitDraft(c);
  const weeks = { amount: 1, unit: "weeks" } as unknown as { amount: number; unit: "days" };

  // Act
  const result = await draft.save(draft.pause(weeks));

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => issue.code)).toStrictEqual(["invalid_wait_duration"]);
});

it("a Flow input connected to a Wait saves but cannot run", async (c) => {
  // Arrange
  const draft = await waitDraft(c);

  // Act
  const saved = await draft.save(draft.pause({ amount: 5, unit: "minutes" }), ["coder", "pause"]);

  // Assert
  assert(saved.ok);
  expect(saved.value.graph.flowInput.targetBlockIds).toStrictEqual(["coder", "pause"]);
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["flow_input_wait", "graph.flowInput.targetBlockIds.1"],
  ]);
});
