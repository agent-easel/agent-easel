import { expect, it } from "vite-plus/test";
import type { ConditionCheck, FlowBlock } from "@agent-easel/contracts";
import {
  checkOfKind,
  checkText,
  checkWithOperator,
  incomingSources,
  ruleSummary,
} from "../src/condition-checks.ts";
import { checkedRule } from "./support/conditions.ts";

const position = { x: 0, y: 0 };
const reviewer: FlowBlock = {
  id: "reviewer",
  name: "Code Reviewer",
  position,
  kind: "agent",
  agentId: null,
  hiddenExitIds: [],
  localExits: ["pass", "fail"].map((id) => ({
    id,
    name: id,
    description: "",
    messageRequired: false,
  })),
  revisitInstruction: "",
  revisitContext: "keep",
};
const gate: FlowBlock = {
  id: "gate",
  name: "Gate",
  position,
  kind: "condition",
  rules: [],
  otherwise: { id: "otherwise" },
};
const names = {
  graph: {
    flowInput: { position, targetBlockIds: ["reviewer"] },
    blocks: [reviewer, gate],
    connections: ["pass", "fail"].map((exitId) => ({
      sourceBlockId: "reviewer",
      exitId,
      targetBlockId: "gate",
    })),
  },
  agents: [],
};
const phrases = [".tsx", "design token"];

it.for<[ConditionCheck, string, string]>([
  [
    { kind: "message", operator: "contains-any", phrases },
    "contains “.tsx” +1",
    "Message contains any of “.tsx”, “design token”",
  ],
  [{ kind: "message", operator: "empty" }, "empty message", "Message is empty"],
  [
    { kind: "flow-input", operator: "contains-none", phrases: ["urgent"] },
    "Flow input without “urgent”",
    "Flow input contains none of “urgent”",
  ],
  [
    { kind: "source", operator: "is", blockId: "reviewer", exitId: "fail" },
    "from Code Reviewer · fail",
    "Came from is Code Reviewer · fail",
  ],
  [
    { kind: "source", operator: "is-not", blockId: "removed", exitId: null },
    "not from Missing block",
    "Came from is not Missing block",
  ],
  [
    { kind: "arrival", operator: "at-most", number: 1_200 },
    "arrival ≤ 1,200",
    "Arrival number at most 1,200",
  ],
])("a check reads short on the canvas and in full in a comparison: %o", ([check, short, full]) => {
  // Act
  const summary = ruleSummary(checkedRule("rule", "Rule", [check]), names);
  const text = checkText(check, names);

  // Assert
  expect(summary).toBe(short);
  expect(text).toBe(full);
});

it("a rule's checks read joined by a comma when all must hold and by or when any may", () => {
  // Arrange
  const checks: ConditionCheck[] = [
    { kind: "arrival", operator: "at-least", number: 4 },
    { kind: "message", operator: "empty" },
  ];

  // Act
  const all = ruleSummary(checkedRule("rule", "Rule", checks), names);
  const any = ruleSummary(checkedRule("rule", "Rule", checks, "any"), names);

  // Assert
  expect(all).toBe("arrival ≥ 4, empty message");
  expect(any).toBe("arrival ≥ 4 or empty message");
});

it("changing a check's kind or operator keeps its phrases while the new check looks for some", () => {
  // Arrange
  const check: ConditionCheck = { kind: "message", operator: "contains-any", phrases };

  // Act
  const kept = checkOfKind(check, "flow-input");
  const negated = checkWithOperator(check, "contains-none");
  const dropped = checkWithOperator(check, "empty");

  // Assert
  expect(kept).toStrictEqual({ kind: "flow-input", operator: "contains-any", phrases });
  expect(negated).toStrictEqual({ kind: "message", operator: "contains-none", phrases });
  expect(dropped).toStrictEqual({ kind: "message", operator: "empty" });
});

it("a Condition offers the blocks wired into it, each with the exits that enter it", () => {
  // Act
  const sources = incomingSources("gate", names);

  // Assert
  expect(sources).toStrictEqual([
    {
      id: "reviewer",
      name: "Code Reviewer",
      exits: [
        { id: "pass", name: "pass" },
        { id: "fail", name: "fail" },
      ],
    },
  ]);
});
