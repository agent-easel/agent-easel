import { assert, expect, it } from "@effect/vitest";
import type { ConditionCheck } from "@agent-easel/contracts";
import { conditionDraft, readFlowAfterRestart } from "./support/domain-setup.ts";
import {
  checkedRule,
  conditionBlock,
  conditionRule,
  connection,
  continuationStep,
  OTHERWISE,
} from "./support/scenarios.ts";

it("a Condition with descending rules between an Agent and a Human step saves ready, with its outputs wired, and reads back after restart", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock(
    "gate",
    "Escalate",
    [conditionRule("end", "  End branch ", 5), conditionRule("ask", "Ask a person", 3)],
    { x: 400, y: 0 },
  );
  const saved = await draft.save({
    blocks: [draft.coder, gate, draft.review],
    connections: [
      connection("coder", "done", "gate"),
      connection("gate", "end", "human"),
      connection("gate", "ask", "human"),
      connection("gate", OTHERWISE, "coder"),
    ],
  });
  assert(saved.ok);
  await draft.factory.close();

  // Act
  const recovered = await readFlowAfterRestart(draft.harness, draft.flowId);

  // Assert
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
  expect(saved.value.graph.blocks[1]).toStrictEqual({
    id: "gate",
    kind: "condition",
    name: "Escalate",
    rules: [
      {
        id: "end",
        name: "End branch",
        match: "all",
        checks: [{ kind: "arrival", operator: "at-least", number: 5 }],
      },
      {
        id: "ask",
        name: "Ask a person",
        match: "all",
        checks: [{ kind: "arrival", operator: "at-least", number: 3 }],
      },
    ],
    otherwise: { id: "otherwise" },
    position: { x: 400, y: 0 },
  });
  expect(recovered).toStrictEqual(saved);
});

it("a Condition with only Otherwise is a ready pass-through", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, conditionBlock("gate", "Pass on", []), draft.review],
    connections: [connection("coder", "done", "gate"), connection("gate", OTHERWISE, "human")],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
});

it("a Condition with more rules than an Agent may have exits saves ready, bounded only by the graph and body budgets", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const rules = Array.from({ length: 101 }, (_, i) =>
    conditionRule(`rule-${i}`, `Route ${i}`, 102 - i),
  );

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, conditionBlock("gate", "Many routes", rules)],
    connections: [
      connection("coder", "done", "gate"),
      ...[...rules.map((rule) => rule.id), OTHERWISE].map((id) => connection("gate", id, "coder")),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
  expect(saved.value.graph.blocks[1]).toMatchObject({ rules });
});

it("an unfinished Condition saves, and readiness names each rule row that blocks Start", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Escalate", [
    conditionRule("blank", " ", 4),
    conditionRule("missing", "No arrival yet", null),
    conditionRule("early", "Early", 3),
    conditionRule("late", "Late", 5),
    conditionRule("named", "Otherwise", 2),
    conditionRule("first", "Everything", 1),
  ]);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate],
    connections: [
      connection("coder", "done", "gate"),
      ...[...gate.rules.map((rule) => rule.id), OTHERWISE].map((id) =>
        connection("gate", id, "coder"),
      ),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.graph.blocks[1]).toMatchObject({
    rules: [{ name: "" }, { checks: [{ number: null }] }, {}, {}, {}, {}],
  });
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["condition_rule_name_required", "graph.blocks.1.rules.0.name"],
    ["condition_arrival_required", "graph.blocks.1.rules.1.checks.0.number"],
    ["condition_rule_shadowed", "graph.blocks.1.rules.3.checks"],
    ["condition_rule_name_duplicate", "graph.blocks.1.rules.4.name"],
    ["condition_otherwise_unreachable", "graph.blocks.1.rules.5.checks"],
  ]);
});

it("an unconnected Condition output, Otherwise included, saves but is not ready, naming the output", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Escalate", [conditionRule("ask", "Ask a person", 3)]);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate, draft.review],
    connections: [connection("coder", "done", "gate"), connection("gate", "ask", "human")],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness).toStrictEqual({
    ready: false,
    issues: [
      {
        code: "condition_output_unconnected",
        path: "graph.blocks.1",
        message: 'Escalate: connect output "Otherwise". A Condition output cannot end a branch.',
      },
    ],
  });
});

it.for([
  ["text", "3"],
  ["fraction", 2.5],
  ["zero", 0],
  ["beyond the largest exact integer", 2 ** 53],
] as const)(
  "an arrival number that is %s is rejected without rounding and appends no revision",
  async ([, number], c) => {
    // Arrange
    const draft = await conditionDraft(c);
    const rule = conditionRule("ask", "Ask", number as number);

    // Act
    const result = await draft.save({
      blocks: [draft.coder, conditionBlock("gate", "Escalate", [rule])],
      connections: [],
    });

    // Assert
    assert(!result.ok);
    expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
      ["invalid_condition_arrival", "graph.blocks.1.rules.0.checks.0.number"],
    ]);
    const flow = await draft.factory.getFlow(draft.flowId);
    assert(flow.ok);
    expect(flow.value.revision).toBe(1);
  },
);

it("an arrival number of the largest exact integer saves unchanged", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Escalate", [
    conditionRule("ask", "Ask", Number.MAX_SAFE_INTEGER),
  ]);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate],
    connections: [
      connection("coder", "done", "gate"),
      connection("gate", "ask", "coder"),
      connection("gate", OTHERWISE, "coder"),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness.ready).toBe(true);
  expect(saved.value.graph.blocks[1]).toMatchObject({
    rules: [{ checks: [{ number: 9_007_199_254_740_991 }] }],
  });
});

it("Condition rule IDs repeated or equal to the Otherwise output's ID are rejected", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Escalate", [
    conditionRule("ask", "Ask", 4),
    conditionRule("ask", "Ask again", 3),
    conditionRule(OTHERWISE, "Fallback", 2),
  ]);

  // Act
  const result = await draft.save({ blocks: [draft.coder, gate], connections: [] });

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["invalid_condition_rule_id", "graph.blocks.1.rules.1.id"],
    ["invalid_condition_rule_id", "graph.blocks.1.rules.2.id"],
  ]);
});

it("a Condition without its fixed Otherwise output is rejected", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const { otherwise: _otherwise, ...gate } = conditionBlock("gate", "Escalate", []);

  // Act
  const result = await draft.save({
    blocks: [draft.coder, gate as ReturnType<typeof conditionBlock>],
    connections: [],
  });

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["invalid_condition_otherwise", "graph.blocks.1.otherwise"],
  ]);
});

it("a wire from an output the Condition does not have is rejected", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Escalate", [conditionRule("ask", "Ask", 3)]);

  // Act
  const result = await draft.save({
    blocks: [draft.coder, gate, draft.review],
    connections: [connection("coder", "done", "gate"), connection("gate", "removed", "human")],
  });

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["invalid_connection", "graph.connections.1"],
  ]);
});

it("a Flow input connected to a Condition is rejected", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);

  // Act
  const result = await draft.save(
    { blocks: [draft.coder, conditionBlock("gate", "Escalate", [])], connections: [] },
    ["coder", "gate"],
  );

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["invalid_flow_input_target", "graph.flowInput.targetBlockIds.1"],
  ]);
});

it("a loop through only Conditions and a Continuation saves but cannot run, naming the loop", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Escalate", [conditionRule("ask", "Ask", 3)]);
  const nudge = continuationStep("nudge", "Nudge", "Try once more.");

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate, nudge, draft.review],
    connections: [
      connection("coder", "done", "gate"),
      connection("gate", "ask", "human"),
      connection("gate", OTHERWISE, "nudge"),
      connection("nudge", "output", "gate"),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness.issues).toStrictEqual([
    {
      code: "condition_cycle",
      path: "graph.blocks.1",
      message:
        "Escalate loops back to itself through only Conditions, Continuations and Notifications (Escalate → Nudge → Escalate). Route the loop through an Agent, Human step or Wait.",
    },
  ]);
});

it("a Condition with every kind of check saves ready, its phrases trimmed", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Sort", [
    checkedRule(
      "stop",
      "Stop",
      [
        { kind: "arrival", operator: "at-least", number: 4 },
        { kind: "message", operator: "empty" },
      ],
      "any",
    ),
    checkedRule("ui", "UI work", [
      { kind: "source", operator: "is", blockId: "coder", exitId: "done" },
      { kind: "message", operator: "contains-any", phrases: [" .tsx ", "design token"] },
      { kind: "flow-input", operator: "contains-none", phrases: ["backend only"] },
    ]),
  ]);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate, draft.review],
    connections: [
      connection("coder", "done", "gate"),
      connection("gate", "stop", "human"),
      connection("gate", "ui", "human"),
      connection("gate", OTHERWISE, "coder"),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness).toStrictEqual({ ready: true, issues: [] });
  expect(saved.value.graph.blocks[1]).toMatchObject({
    rules: [
      gate.rules[0],
      {
        match: "all",
        checks: [{ exitId: "done" }, { phrases: [".tsx", "design token"] }, { kind: "flow-input" }],
      },
    ],
  });
});

it("unfinished checks save, and readiness names the check each one needs", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Sort", [
    checkedRule("none", "No checks", []),
    checkedRule("phrases", "No phrases", [
      { kind: "message", operator: "not-empty" },
      { kind: "message", operator: "contains-any", phrases: [] },
    ]),
    checkedRule("source", "No block", [
      { kind: "source", operator: "is", blockId: null, exitId: null },
    ]),
    checkedRule("unwired", "Unwired block", [
      { kind: "source", operator: "is-not", blockId: "human", exitId: null },
    ]),
    checkedRule("unwired-exit", "Unwired exit", [
      { kind: "source", operator: "is", blockId: "coder", exitId: "blocked" },
    ]),
    checkedRule("impossible", "Between nothing", [
      { kind: "arrival", operator: "at-least", number: 5 },
      { kind: "arrival", operator: "at-most", number: 4 },
    ]),
  ]);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate, draft.review],
    connections: [
      connection("coder", "done", "gate"),
      ...[...gate.rules.map((rule) => rule.id), OTHERWISE].map((id) =>
        connection("gate", id, "human"),
      ),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["condition_checks_required", "graph.blocks.1.rules.0.checks"],
    ["condition_phrases_required", "graph.blocks.1.rules.1.checks.1.phrases"],
    ["condition_source_required", "graph.blocks.1.rules.2.checks.0.blockId"],
    ["condition_source_unconnected", "graph.blocks.1.rules.3.checks.0.blockId"],
    ["condition_source_unconnected", "graph.blocks.1.rules.4.checks.0.blockId"],
    ["condition_rule_impossible", "graph.blocks.1.rules.5.checks"],
  ]);
});

it("arrival checks that leave a later rule or Otherwise nothing to select are named, and a check on the message never is", async (c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const atLeast = (number: number): ConditionCheck => ({
    kind: "arrival",
    operator: "at-least",
    number,
  });
  const atMost = (number: number): ConditionCheck => ({
    kind: "arrival",
    operator: "at-most",
    number,
  });
  const gate = conditionBlock("gate", "Sort", [
    checkedRule("early", "Early", [atMost(2)]),
    checkedRule("text", "Mentions a bug", [
      { kind: "message", operator: "contains-any", phrases: ["bug"] },
    ]),
    checkedRule("first", "First", [
      atMost(1),
      { kind: "message", operator: "contains-any", phrases: ["bug"] },
    ]),
    checkedRule("late", "Late", [atLeast(3)]),
  ]);

  // Act
  const saved = await draft.save({
    blocks: [draft.coder, gate, draft.review],
    connections: [
      connection("coder", "done", "gate"),
      ...[...gate.rules.map((rule) => rule.id), OTHERWISE].map((id) =>
        connection("gate", id, "human"),
      ),
    ],
  });

  // Assert
  assert(saved.ok);
  expect(saved.value.readiness.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    ["condition_rule_shadowed", "graph.blocks.1.rules.2.checks"],
    ["condition_otherwise_unreachable", "graph.blocks.1.rules.3.checks"],
  ]);
});

it.for([
  ["an unknown kind", { kind: "pattern", operator: "is" }, "invalid_condition_check", ""],
  [
    "another kind's operator",
    { kind: "arrival", operator: "empty" },
    "invalid_condition_check",
    "",
  ],
  [
    "a field it does not have",
    { kind: "message", operator: "empty", phrases: ["ok"] },
    "condition_check_fields_forbidden",
    "",
  ],
  [
    "a blank phrase",
    { kind: "message", operator: "contains-any", phrases: ["ok", " "] },
    "invalid_condition_phrases",
    ".phrases",
  ],
  [
    "too many phrases",
    { kind: "flow-input", operator: "contains-none", phrases: Array(51).fill("ok") },
    "invalid_condition_phrases",
    ".phrases",
  ],
  [
    "an exit of no block",
    { kind: "source", operator: "is", blockId: null, exitId: "done" },
    "invalid_condition_source",
    ".blockId",
  ],
] as const)("a check with %s is rejected", async ([, check, code, field], c) => {
  // Arrange
  const draft = await conditionDraft(c);
  const gate = conditionBlock("gate", "Sort", [
    checkedRule("ask", "Ask", [check as unknown as ConditionCheck]),
  ]);

  // Act
  const result = await draft.save({ blocks: [draft.coder, gate], connections: [] });

  // Assert
  assert(!result.ok);
  expect(result.error.issues.map((issue) => [issue.code, issue.path])).toStrictEqual([
    [code, `graph.blocks.1.rules.0.checks.0${field}`],
  ]);
});
