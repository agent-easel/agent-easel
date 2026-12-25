import { expect, it } from "vite-plus/test";
import type { FlowContent } from "../src/flow-draft.ts";
import { comparedFlowLines } from "../src/flow-revision-content.ts";
import type { FlowEnding } from "@agent-easel/contracts";

import { diffRevisionLines } from "../src/revision-diff.ts";
import { checkedRule } from "./support/conditions.ts";

it("an inserted repeat is highlighted even when the prompt already contains the same instruction", () => {
  // Arrange
  const mine = ["First", "Check the change.", "Finish"];
  const theirs = ["First", "Check the change.", "Check the change.", "Finish"];

  // Act
  const diff = diffRevisionLines(mine, theirs);

  // Assert
  expect(diff.mineChanged).toStrictEqual([false, false, false]);
  expect(diff.theirsChanged).toStrictEqual([false, false, true, false]);
});

it("swapping two prompt lines is visible on both sides", () => {
  // Arrange
  const mine = ["First", "Build", "Review", "Finish"];
  const theirs = ["First", "Review", "Build", "Finish"];

  // Act
  const diff = diffRevisionLines(mine, theirs);

  // Assert
  expect(diff.mineChanged).toContain(true);
  expect(diff.theirsChanged).toContain(true);
  expect(diff.mineChanged.filter(Boolean)).toHaveLength(1);
  expect(diff.theirsChanged.filter(Boolean)).toHaveLength(1);
});

it("a new Flow revision exposes Wait, Continuation, Notification and Condition edits in the compared panes", () => {
  // Arrange
  const blocks = [
    { id: "wait", name: "Pause", position: { x: 0, y: 0 } },
    { id: "continuation", name: "Review again", position: { x: 300, y: 0 } },
    { id: "notification", name: "Reviewed", position: { x: 450, y: 0 } },
    { id: "condition", name: "Route", position: { x: 600, y: 0 } },
  ] as const;
  const flow = (
    amount: number,
    prompt: string,
    message: string,
    phrases: readonly string[],
  ): FlowContent => ({
    name: "Review",
    workspace: { mode: "checkout" },
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      finish: { position: { x: 800, y: 0 }, endings: [] },
      connections: [],
      blocks: [
        { ...blocks[0], kind: "wait", duration: { amount, unit: "minutes" } },
        { ...blocks[1], kind: "continuation", prompt },
        { ...blocks[2], kind: "notification", message },
        {
          ...blocks[3],
          kind: "condition",
          rules: [
            checkedRule("route", "Approve", [
              { kind: "message", operator: "contains-any", phrases },
            ]),
          ],
          otherwise: { id: "otherwise" },
        },
      ],
    },
  });
  const mine = comparedFlowLines(flow(5, "Check the tests.", "Tests checked.", ["approved"]), []);
  const theirs = comparedFlowLines(
    flow(15, "Check the build.", "Build checked.", ["approved", "LGTM"]),
    [],
  );

  // Act
  const { theirsChanged } = diffRevisionLines(mine, theirs);

  // Assert
  expect(theirs.filter((_, index) => theirsChanged[index])).toStrictEqual([
    "    Wait for  15 minutes",
    "      Check the build.",
    "      Build checked.",
    expect.objectContaining({ text: "      Message contains any of “approved”, “LGTM”" }),
  ]);
});

it("a new Flow revision exposes an Agent block's revisitContext change in the compared panes", () => {
  // Arrange
  const flow = (revisitContext: "keep" | "fresh"): FlowContent => ({
    name: "Loop",
    workspace: { mode: "checkout" },
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["poll"] },
      finish: { position: { x: 800, y: 0 }, endings: [] },
      connections: [],
      blocks: [
        {
          id: "poll",
          name: "Poller",
          kind: "agent",
          agentId: null,
          position: { x: 240, y: 0 },
          hiddenExitIds: [],
          localExits: [],
          revisitInstruction: "",
          revisitContext,
        },
      ],
    },
  });
  const mine = comparedFlowLines(flow("keep"), []);
  const theirs = comparedFlowLines(flow("fresh"), []);

  // Act
  const { theirsChanged } = diffRevisionLines(mine, theirs);

  // Assert
  expect(theirs.filter((_, index) => theirsChanged[index])).toStrictEqual([
    "    On revisit  Fresh context",
  ]);
});

it("the compared revisions expose edits to Finish position and the ending contract", () => {
  // Arrange
  const oldEnding: FlowEnding = {
    id: "delivered",
    name: "Delivered",
    description: "Work is ready",
    output: "optional",
    outputDescription: "Reviewer name",
  };
  const flow = (x: number, ending: FlowEnding): FlowContent => ({
    name: "Delivery",
    workspace: { mode: "checkout" },
    graph: {
      flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
      finish: { position: { x, y: 0 }, endings: [ending] },
      blocks: [],
      connections: [],
    },
  });
  const mine = comparedFlowLines(flow(600, oldEnding), []);
  const theirs = comparedFlowLines(
    flow(800, {
      ...oldEnding,
      name: "In review",
      description: "PR opened",
      output: "required",
      outputDescription: "PR URL",
    }),
    [],
  );

  // Act
  const { theirsChanged } = diffRevisionLines(mine, theirs);

  // Assert
  expect(theirs.filter((_, index) => theirsChanged[index])).toStrictEqual([
    "    Position  800, 0",
    expect.objectContaining({ text: "    Ending  In review" }),
    "      PR opened",
    "    Output  required",
    "      PR URL",
  ]);
});

it("a Subflow's ending is named where a Condition checks for it and on the wire that leaves by it", () => {
  // Arrange
  const position = { x: 0, y: 0 };
  const ending: FlowEnding = {
    id: "delivered",
    name: "Delivered",
    description: "",
    output: "optional",
    outputDescription: "",
  };
  const release = { graph: { finish: { position, endings: [ending] } } };
  const content: FlowContent = {
    name: "Ship",
    workspace: { mode: "checkout" },
    graph: {
      flowInput: { position, targetBlockIds: ["release"] },
      blocks: [
        { id: "release", name: "Release", position, kind: "subflow", flowId: "release-flow" },
        {
          id: "gate",
          name: "Gate",
          position,
          kind: "condition",
          rules: [
            checkedRule("shipped", "Shipped", [
              { kind: "source", operator: "is", blockId: "release", exitId: "delivered" },
            ]),
          ],
          otherwise: { id: "otherwise" },
        },
      ],
      connections: [{ sourceBlockId: "release", exitId: "delivered", targetBlockId: "gate" }],
    },
  };

  // Act
  const lines = comparedFlowLines(content, [], new Map([["release-flow", release]]));

  // Assert
  expect(lines).toContainEqual(
    expect.objectContaining({ text: "      Came from is Release · Delivered" }),
  );
  expect(lines).toContainEqual(expect.objectContaining({ text: "  Release · Delivered → Gate" }));
});
