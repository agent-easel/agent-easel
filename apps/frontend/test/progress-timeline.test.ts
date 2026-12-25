import { expect, it } from "vite-plus/test";
import type {
  FlowBlock,
  RunActivation,
  RunBlock,
  RunDetail,
  SubflowInvocation,
} from "@agent-easel/contracts";
import { progressTimeline, subflowRun } from "@agent-easel/domain-validation";
import { subflowRunWithSources } from "../src/run-subflows.ts";
import { arrivalRule, checkedRule } from "./support/conditions.ts";
import { attention, block as runBlock, runDetail } from "./support/run.ts";

type Report = RunDetail["reports"][number];

const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

const agentBlock = (id: string, name: string, exits: readonly string[]): FlowBlock => ({
  id,
  name,
  position: { x: 0, y: 0 },
  kind: "agent",
  agentId: null,
  hiddenExitIds: [],
  localExits: exits.map((exit) => ({
    id: exit.toLowerCase(),
    name: exit,
    description: "",
    messageRequired: false,
  })),
  revisitInstruction: "",
  revisitContext: "keep",
});

const humanBlock = (id: string, name: string): FlowBlock => ({
  id,
  name,
  position: { x: 0, y: 0 },
  kind: "human",
});

const activation = (id: string, blockId: string, minute: number, cause: string): RunActivation => ({
  id,
  blockId,
  cause,
  phase: "finished",
  problem: null,
  createdAt: at(minute),
  delegation: { requestKey: id, inputFingerprint: id, state: "planned" },
});

const report = (activationId: string, blockId: string, minute: number, exitId: string): Report => ({
  id: `report-${activationId}`,
  blockId,
  executionId: null,
  fingerprint: activationId,
  status: "finished",
  exitId,
  recipients: [],
  acceptedAt: at(minute),
  activationId,
});

const intent = (
  id: string,
  blockId: string,
  source: Partial<RunDetail["intents"][number]>,
): RunDetail["intents"][number] => ({
  id,
  blockId,
  targetEndingId: null,
  reportId: null,
  occurrenceId: null,
  sourceBlockId: null,
  exitId: null,
  waitArrivalId: null,
  conditionArrivalId: null,
  origin: null,
  payloadRetained: false,
  reference: null,
  kind: "handoff",
  state: "acknowledged",
  requestKey: null,
  fingerprint: id,
  contextId: "context",
  reservedAt: null,
  problem: null,
  ...source,
});

const recorded = (blockId: string, state: RunBlock["state"]): RunBlock => ({
  ...runBlock(blockId),
  state,
});

function run(blocks: readonly FlowBlock[], change: Partial<RunDetail>): RunDetail {
  const base = runDetail();
  return {
    ...base,
    definitions: {
      ...base.definitions,
      flow: {
        ...base.definitions.flow,
        graph: { ...base.definitions.flow.graph, blocks: [...blocks] },
      },
    },
    blocks: [],
    events: [],
    ...change,
  };
}

it("a linear Run lists each Block visit in order with its kind, state, time and the exit it took", () => {
  // Arrange
  const detail = run([agentBlock("plan", "Plan", ["Done"]), humanBlock("review", "Review")], {
    blocks: [recorded("plan", "finished"), recorded("review", "finished")],
    activations: [activation("plan-1", "plan", 1, "start:plan")],
    reports: [report("plan-1", "plan", 4, "done")],
    intents: [
      intent("to-review", "review", {
        reportId: "report-plan-1",
        sourceBlockId: "plan",
        exitId: "done",
      }),
    ],
    humanOccurrences: [
      {
        id: "review-1",
        blockId: "review",
        incomingIntentId: "to-review",
        state: "answered",
        context: null,
        appearedAt: at(5),
        settledAt: at(9),
        exitId: "approve",
        chatConfirmationUntil: null,
      },
    ],
  });

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toStrictEqual([
    {
      kind: "visit",
      key: "agent:plan-1",
      blockId: "plan",
      name: "Plan",
      state: "finished",
      at: at(1),
      visit: 1,
      exit: { id: "done", name: "Done" },
      attention: null,
    },
    {
      kind: "visit",
      key: "human:review-1",
      blockId: "review",
      name: "Review",
      state: "finished",
      at: at(5),
      visit: 1,
      exit: { id: "approve", name: "Approve" },
      attention: null,
    },
  ]);
});

const waitBlock = (id: string, name: string): FlowBlock => ({
  id,
  name,
  position: { x: 0, y: 0 },
  kind: "wait",
  duration: { amount: 5, unit: "minutes" },
});

it("a revisited Block gets a visit index and only its current visit shows the Block's live state", () => {
  // Arrange
  const detail = run(
    [
      agentBlock("code", "Code", ["Done"]),
      agentBlock("review", "Review", ["Approved", "Changes requested"]),
      waitBlock("pause", "Cool down"),
    ],
    {
      blocks: [
        recorded("code", "working"),
        recorded("review", "finished"),
        recorded("pause", "finished"),
      ],
      activations: [
        activation("code-1", "code", 1, "start:code"),
        activation("review-1", "review", 3, "report:report-code-1/recipient:review"),
        { ...activation("code-2", "code", 12, "wait:pause-1/recipient:code"), phase: "delegating" },
      ],
      reports: [
        report("code-1", "code", 2, "done"),
        report("review-1", "review", 4, "changes requested"),
      ],
      intents: [
        intent("to-pause", "pause", {
          reportId: "report-review-1",
          sourceBlockId: "review",
          exitId: "changes requested",
        }),
      ],
      waitArrivals: [
        {
          id: "pause-1",
          blockId: "pause",
          incomingIntentId: "to-pause",
          state: "forwarded",
          forwardedBy: "timer",
          message: null,
          origin: null,
          startedAt: at(5),
          deadlineAt: at(10),
          settledAt: at(10),
        },
      ],
    },
  );

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:code-1", visit: 1, state: "finished", exit: { name: "Done" } },
    { key: "agent:review-1", visit: 1, state: "finished", exit: { name: "Changes requested" } },
    { key: "wait:pause-1", visit: 1, state: "finished", exit: null },
    { key: "agent:code-2", visit: 2, state: "working", exit: null },
  ]);
  expect(rows).toHaveLength(4);
});

const joinBlock = (id: string, name: string): FlowBlock => ({
  id,
  name,
  position: { x: 0, y: 0 },
  kind: "join",
});

const runEvent = (
  sequence: number,
  kind: string,
  blockId: string,
  minute: number,
  change: Partial<RunDetail["events"][number]> = {},
): RunDetail["events"][number] => ({
  sequence,
  kind,
  observedAt: at(minute),
  sourceAt: null,
  engineStatus: null,
  executionId: null,
  causeId: null,
  blockId,
  ...change,
});

it("parallel branches come out as one group with one branch each, followed by the Join's arrival progress", () => {
  // Arrange
  const detail = run(
    [
      agentBlock("plan", "Plan", ["Done"]),
      agentBlock("code", "Code", ["Done"]),
      agentBlock("docs", "Docs", ["Done"]),
      joinBlock("merge", "Merge"),
    ],
    {
      blocks: [
        recorded("plan", "finished"),
        recorded("code", "finished"),
        recorded("docs", "working"),
        recorded("merge", "waiting"),
      ],
      activations: [
        activation("plan-1", "plan", 1, "start:plan"),
        activation("docs-1", "docs", 3, "report:report-plan-1/recipient:docs"),
        activation("code-1", "code", 3, "report:report-plan-1/recipient:code"),
      ],
      reports: [
        { ...report("plan-1", "plan", 2, "done"), recipients: ["code", "docs"] },
        { ...report("code-1", "code", 6, "done"), recipients: ["merge"] },
      ],
      joins: [{ blockId: "merge", round: 1, sources: 2, arrived: 1, queued: 0, latest: null }],
      events: [runEvent(1, "handoff-created", "merge", 6, { causeId: "to-merge" })],
    },
  );

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { kind: "visit", key: "agent:plan-1" },
    {
      kind: "parallel",
      key: "parallel:agent:plan-1",
      at: at(3),
      branches: [
        [{ kind: "visit", key: "agent:code-1", state: "finished", exit: { name: "Done" } }],
        [{ kind: "visit", key: "agent:docs-1", state: "working", exit: null }],
      ],
    },
    {
      kind: "join",
      key: "join:merge:1",
      blockId: "merge",
      name: "Merge",
      state: "waiting",
      at: at(6),
      visit: 1,
      round: 1,
      arrived: 1,
      sources: 2,
      attention: null,
    },
  ]);
  expect(rows).toHaveLength(3);
});

it("a forwarded Join round shows every source arrived and leads into the visits it caused", () => {
  // Arrange
  const detail = run(
    [
      agentBlock("code", "Code", ["Done"]),
      agentBlock("docs", "Docs", ["Done"]),
      joinBlock("merge", "Merge"),
      agentBlock("ship", "Ship", ["Shipped"]),
    ],
    {
      blocks: [
        recorded("code", "finished"),
        recorded("docs", "finished"),
        recorded("merge", "finished"),
        recorded("ship", "working"),
      ],
      definitions: {
        ...runDetail().definitions,
        flow: {
          ...runDetail().definitions.flow,
          graph: {
            ...runDetail().definitions.flow.graph,
            blocks: [
              agentBlock("code", "Code", ["Done"]),
              agentBlock("docs", "Docs", ["Done"]),
              joinBlock("merge", "Merge"),
              agentBlock("ship", "Ship", ["Shipped"]),
            ],
            flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["code", "docs"] },
          },
        },
      },
      activations: [
        activation("code-1", "code", 1, "start:code"),
        activation("docs-1", "docs", 1, "start:docs"),
        activation("ship-1", "ship", 8, "join:round-a/recipient:ship"),
      ],
      reports: [
        { ...report("code-1", "code", 3, "done"), recipients: ["merge"] },
        { ...report("docs-1", "docs", 6, "done"), recipients: ["merge"] },
      ],
      joins: [
        {
          blockId: "merge",
          round: 2,
          sources: 2,
          arrived: 0,
          queued: 0,
          latest: { round: 1, outcome: "forwarded", at: at(7) },
        },
      ],
      events: [
        runEvent(1, "handoff-created", "merge", 3),
        runEvent(2, "handoff-created", "merge", 6),
        runEvent(3, "join-round-forwarded", "merge", 7, {
          causeId: "round-a",
          join: { round: 1 },
        }),
      ],
    },
  );

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    {
      kind: "parallel",
      key: "parallel:start",
      branches: [[{ key: "agent:code-1" }], [{ key: "agent:docs-1" }]],
    },
    { kind: "join", key: "join:merge:1", state: "finished", round: 1, arrived: 2, sources: 2 },
    { kind: "visit", key: "agent:ship-1", state: "working" },
  ]);
  expect(rows).toHaveLength(3);
});

it("a Subflow is one collapsed row whose reference derives the Subflow's own timeline", () => {
  // Arrange
  const placement: FlowBlock = {
    id: "release",
    name: "Release",
    position: { x: 0, y: 0 },
    kind: "subflow",
    flowId: "release-flow",
  };
  const invocation: SubflowInvocation = {
    id: "inv-1",
    number: 1,
    flowId: "release-flow",
    placementBlockId: "release",
    parentInvocationId: null,
    state: "active",
    input: "Release it",
    incomingIntentId: "to-release",
    carriesStartImages: false,
    arrivedAt: at(3),
    completedAt: null,
    blocks: [
      { ...recorded("inv-1/tag", "working"), templateBlockId: "tag", invocationId: "inv-1" },
    ],
    stops: [],
    ending: null,
  };
  const base = run([agentBlock("plan", "Plan", ["Done"]), placement], {});
  const detail: RunDetail = {
    ...base,
    definitions: {
      ...base.definitions,
      subflows: [
        {
          ...base.definitions.flow,
          id: "release-flow",
          name: "Release flow",
          graph: {
            ...base.definitions.flow.graph,
            blocks: [agentBlock("tag", "Tag", ["Tagged"])],
            flowInput: { position: { x: 0, y: 0 }, targetBlockIds: ["tag"] },
          },
        },
      ],
    },
    blocks: [recorded("plan", "finished"), recorded("release", "working"), ...invocation.blocks],
    subflows: [
      {
        blockId: "release",
        templateBlockId: "release",
        parentInvocationId: null,
        total: 1,
        queued: 0,
        defaultInvocation: invocation,
      },
    ],
    activations: [
      activation("plan-1", "plan", 1, "start:plan"),
      { ...activation("tag-1", "inv-1/tag", 4, "start:inv-1/tag"), phase: "delegating" },
    ],
    reports: [{ ...report("plan-1", "plan", 2, "done"), recipients: ["release"] }],
    intents: [
      intent("to-release", "release", {
        reportId: "report-plan-1",
        sourceBlockId: "plan",
        exitId: "done",
      }),
    ],
  };

  // Act
  const rows = progressTimeline(detail);
  const inner = progressTimeline(subflowRun(detail, invocation));

  // Assert
  expect(rows).toStrictEqual([
    expect.objectContaining({ key: "agent:plan-1" }),
    {
      kind: "subflow",
      key: "subflow:inv-1",
      blockId: "release",
      name: "Release",
      state: "working",
      at: at(3),
      visit: 1,
      exit: null,
      attention: null,
      invocation: { id: "inv-1", flowId: "release-flow" },
    },
  ]);
  expect(inner).toMatchObject([
    { kind: "visit", key: "agent:tag-1", blockId: "inv-1/tag", name: "Tag", state: "working" },
  ]);
  expect(inner).toHaveLength(1);
});

it("the visit a pending Needs input or Problem is about is marked with that attention state", () => {
  // Arrange
  const detail = run([agentBlock("code", "Code", ["Done"]), humanBlock("review", "Review")], {
    blocks: [recorded("code", "error"), recorded("review", "waiting")],
    activations: [
      activation("code-1", "code", 1, "start:code"),
      { ...activation("code-2", "code", 6, "human:review-1/recipient:code"), phase: "assessing" },
    ],
    reports: [{ ...report("code-1", "code", 2, "done"), recipients: ["review"] }],
    intents: [
      intent("to-review-1", "review", { reportId: "report-code-1", sourceBlockId: "code" }),
    ],
    humanOccurrences: [
      {
        id: "review-1",
        blockId: "review",
        incomingIntentId: "to-review-1",
        state: "answered",
        context: null,
        appearedAt: at(3),
        settledAt: at(5),
        exitId: "request-changes",
        chatConfirmationUntil: null,
      },
      {
        id: "review-2",
        blockId: "review",
        incomingIntentId: "to-review-2",
        state: "pending",
        context: null,
        appearedAt: at(4),
        settledAt: null,
        exitId: null,
        chatConfirmationUntil: null,
      },
    ],
    attention: [
      { ...attention("review", "human"), occurrenceId: "review-2" },
      attention("code", "execution-failed"),
      { ...attention("code", "missing-report"), settledAt: at(5) },
    ],
  });

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows.map((row) => [row.key, row.kind !== "parallel" && row.attention])).toStrictEqual([
    ["agent:code-1", null],
    ["human:review-1", null],
    ["human:review-2", "needs-input"],
    ["agent:code-2", "problem"],
  ]);
});

it("a Condition visit shows the output it selected and a Continuation visit follows from it", () => {
  // Arrange
  const detail = run(
    [
      agentBlock("code", "Code", ["Done"]),
      {
        id: "gate",
        name: "First try?",
        position: { x: 0, y: 0 },
        kind: "condition",
        rules: [arrivalRule("first", "First try", 1)],
        otherwise: { id: "otherwise" },
      },
      {
        id: "follow",
        name: "Follow up",
        position: { x: 0, y: 0 },
        kind: "continuation",
        prompt: "Go on",
      },
    ],
    {
      blocks: [
        recorded("code", "finished"),
        recorded("gate", "finished"),
        recorded("follow", "sent"),
      ],
      activations: [activation("code-1", "code", 1, "start:code")],
      reports: [{ ...report("code-1", "code", 2, "done"), recipients: ["gate"] }],
      intents: [
        intent("to-follow", "follow", { conditionArrivalId: "arrival-1", sourceBlockId: "gate" }),
      ],
      continuationVisits: [
        {
          id: "follow-1",
          blockId: "follow",
          incomingIntentId: "to-follow",
          kind: "prompt",
          sourceBlockId: "gate",
          bindingId: null,
          activationId: null,
          state: "sent",
          arrivedAt: at(4),
          forwardedAt: null,
        },
      ],
      events: [
        runEvent(1, "condition-selected", "gate", 3, {
          causeId: "arrival-1",
          condition: { arrivalNumber: 1, outputId: "first" },
        }),
      ],
    },
  );

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:code-1" },
    {
      kind: "visit",
      key: "condition:arrival-1",
      name: "First try?",
      state: "finished",
      at: at(3),
      exit: { id: "first", name: "First try" },
    },
    {
      kind: "visit",
      key: "continuation:follow-1",
      name: "Follow up",
      state: "working",
      at: at(4),
      exit: null,
    },
  ]);
  expect(rows).toHaveLength(3);
});

it("a visit whose cause the Run read does not record follows the latest visit of a Block wired into it", () => {
  // Arrange
  const base = run(
    [
      agentBlock("plan", "Plan", ["Done"]),
      {
        id: "gate",
        name: "Gate",
        position: { x: 0, y: 0 },
        kind: "condition",
        rules: [],
        otherwise: { id: "otherwise" },
      },
      agentBlock("docs", "Docs", ["Done"]),
    ],
    {},
  );
  const detail: RunDetail = {
    ...base,
    definitions: {
      ...base.definitions,
      flow: {
        ...base.definitions.flow,
        graph: {
          ...base.definitions.flow.graph,
          connections: [
            { sourceBlockId: "plan", exitId: "done", targetBlockId: "gate" },
            { sourceBlockId: "plan", exitId: "done", targetBlockId: "docs" },
          ],
        },
      },
    },
    blocks: [
      recorded("plan", "finished"),
      recorded("gate", "finished"),
      recorded("docs", "working"),
    ],
    activations: [
      activation("plan-1", "plan", 1, "start:plan"),
      activation("docs-1", "docs", 3, "report:report-plan-1/recipient:docs"),
    ],
    reports: [{ ...report("plan-1", "plan", 2, "done"), recipients: ["gate", "docs"] }],
    events: [
      runEvent(1, "condition-selected", "gate", 4, {
        causeId: "arrival-1",
        condition: { arrivalNumber: 1, outputId: "otherwise" },
      }),
    ],
  };

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:plan-1" },
    {
      kind: "parallel",
      branches: [[{ key: "agent:docs-1" }], [{ key: "condition:arrival-1" }]],
    },
  ]);
  expect(rows).toHaveLength(2);
});

const subflowPlacement = (id: string, name: string, flowId = "release-flow"): FlowBlock => ({
  id,
  name,
  position: { x: 0, y: 0 },
  kind: "subflow",
  flowId,
});

const subflowInvocation = (
  id: string,
  number: number,
  minute: number,
  change: Partial<SubflowInvocation> = {},
): SubflowInvocation => ({
  id,
  number,
  flowId: "release-flow",
  placementBlockId: "release",
  parentInvocationId: null,
  state: "returned",
  input: "Release it",
  carriesStartImages: false,
  arrivedAt: at(minute),
  completedAt: null,
  blocks: [],
  stops: [],
  ending: null,
  ...change,
});

function subflowDetail(
  outer: readonly FlowBlock[],
  inner: readonly FlowBlock[],
  change: Partial<RunDetail>,
): RunDetail {
  const base = run(outer, change);
  return {
    ...base,
    definitions: {
      ...base.definitions,
      subflows: [
        {
          ...base.definitions.flow,
          id: "release-flow",
          name: "Release flow",
          graph: {
            ...base.definitions.flow.graph,
            blocks: [...inner],
            flowInput: { position: { x: 0, y: 0 }, targetBlockIds: [] },
          },
        },
      ],
    },
  };
}

const placementSummary = (
  blockId: string,
  defaultInvocation: SubflowInvocation,
  total: number,
): NonNullable<RunDetail["subflows"]>[number] => ({
  blockId,
  templateBlockId: blockId,
  parentInvocationId: defaultInvocation.parentInvocationId,
  total,
  queued: 0,
  defaultInvocation,
});

it("a Subflow row shown for a placement's later invocation carries that invocation's visit number", () => {
  // Arrange
  const third = subflowInvocation("inv-3", 3, 9, { state: "active" });
  const detail = subflowDetail([subflowPlacement("release", "Release")], [], {
    subflows: [placementSummary("release", third, 3)],
  });

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { kind: "subflow", key: "subflow:inv-3", visit: 3, invocation: { id: "inv-3" } },
  ]);
  expect(rows).toHaveLength(1);
});

it("each invocation a placement's invocation page lists is its own Subflow visit with its own reference", () => {
  // Arrange
  const first = subflowInvocation("inv-1", 1, 2, {
    incomingIntentId: "to-release-1",
    ending: {
      endingId: "shipped",
      endingName: "Shipped",
      output: null,
      outputMissing: false,
      sourceBlockId: "inv-1/tag",
      exitId: "tagged",
      authorBlockId: "inv-1/tag",
      origin: null,
      deliveryId: "ending-1",
      acceptedAt: at(4),
      delivery: "released",
      releasedAt: at(4),
      cancelledAt: null,
      recipientCount: 1,
      recipients: [],
    },
    blocks: [
      { ...recorded("inv-1/tag", "finished"), templateBlockId: "tag", invocationId: "inv-1" },
    ],
  });
  const second = subflowInvocation("inv-2", 2, 7, {
    state: "active",
    incomingIntentId: "to-release-2",
    blocks: [
      { ...recorded("inv-2/tag", "working"), templateBlockId: "tag", invocationId: "inv-2" },
    ],
  });
  const detail = subflowDetail(
    [agentBlock("plan", "Plan", ["Done"]), subflowPlacement("release", "Release")],
    [agentBlock("tag", "Tag", ["Tagged"])],
    {
      blocks: [recorded("plan", "working"), recorded("release", "working"), ...second.blocks],
      subflows: [placementSummary("release", second, 2)],
      activations: [
        activation("plan-1", "plan", 1, "start:plan"),
        activation("tag-1", "inv-1/tag", 3, "start:inv-1/tag"),
        activation("plan-2", "plan", 5, "subflow:inv-1/recipient:plan"),
        { ...activation("tag-2", "inv-2/tag", 8, "start:inv-2/tag"), phase: "delegating" },
      ],
      reports: [
        { ...report("plan-1", "plan", 2, "done"), recipients: ["release"] },
        { ...report("plan-2", "plan", 6, "done"), recipients: ["release"] },
      ],
      intents: [
        intent("to-release-1", "release", { reportId: "report-plan-1", sourceBlockId: "plan" }),
        intent("to-release-2", "release", { reportId: "report-plan-2", sourceBlockId: "plan" }),
      ],
    },
  );

  // Act
  const rows = progressTimeline(detail, [second, first]);
  const earlier = progressTimeline(subflowRun(detail, first));

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:plan-1", visit: 1 },
    {
      kind: "subflow",
      key: "subflow:inv-1",
      visit: 1,
      state: "finished",
      exit: { id: "shipped", name: "Shipped" },
      invocation: { id: "inv-1", flowId: "release-flow" },
    },
    { key: "agent:plan-2", visit: 2 },
    {
      kind: "subflow",
      key: "subflow:inv-2",
      visit: 2,
      state: "working",
      invocation: { id: "inv-2", flowId: "release-flow" },
    },
  ]);
  expect(rows).toHaveLength(4);
  expect(earlier).toMatchObject([{ key: "agent:tag-1", blockId: "inv-1/tag", state: "finished" }]);
  expect(earlier).toHaveLength(1);
});

it("Needs input on a Block two Subflow levels deep marks each enclosing Subflow row and keeps its origin", () => {
  // Arrange
  const outer = subflowInvocation("inv-a", 1, 1, {
    state: "active",
    blocks: [
      { ...recorded("inv-a/deploy", "working"), templateBlockId: "deploy", invocationId: "inv-a" },
    ],
  });
  const inner = subflowInvocation("inv-b", 1, 2, {
    state: "active",
    flowId: "deploy-flow",
    placementBlockId: "inv-a/deploy",
    parentInvocationId: "inv-a",
    blocks: [
      {
        ...recorded("inv-b/approve", "waiting"),
        templateBlockId: "approve",
        invocationId: "inv-b",
      },
    ],
  });
  const base = subflowDetail(
    [subflowPlacement("release", "Release")],
    [subflowPlacement("deploy", "Deploy", "deploy-flow")],
    {
      blocks: [recorded("release", "working"), ...outer.blocks, ...inner.blocks],
      subflows: [placementSummary("release", outer, 1), placementSummary("inv-a/deploy", inner, 1)],
      humanOccurrences: [
        {
          id: "approve-1",
          blockId: "inv-b/approve",
          incomingIntentId: "to-approve",
          state: "pending",
          context: null,
          appearedAt: at(3),
          settledAt: null,
          exitId: null,
          chatConfirmationUntil: null,
        },
      ],
      attention: [
        {
          ...attention("inv-b/approve", "human"),
          invocationId: "inv-b",
          occurrenceId: "approve-1",
        },
      ],
    },
  );
  const releaseFlow = base.definitions.subflows![0]!;
  const detail: RunDetail = {
    ...base,
    definitions: {
      ...base.definitions,
      subflows: [
        releaseFlow,
        {
          ...releaseFlow,
          id: "deploy-flow",
          name: "Deploy flow",
          graph: { ...releaseFlow.graph, blocks: [humanBlock("approve", "Approve")] },
        },
      ],
    },
  };

  // Act
  const top = progressTimeline(detail);
  const middle = progressTimeline(subflowRun(detail, outer));
  const deepest = progressTimeline(subflowRun(detail, inner));

  // Assert
  expect(top).toMatchObject([{ key: "subflow:inv-a", attention: "needs-input" }]);
  expect(middle).toMatchObject([{ key: "subflow:inv-b", attention: "needs-input" }]);
  expect(deepest).toMatchObject([{ key: "human:approve-1", attention: "needs-input" }]);
  expect(detail.attention).toMatchObject([
    { blockId: "inv-b/approve", invocationId: "inv-b", occurrenceId: "approve-1" },
  ]);
});

it("a Subflow row needs input while a Block inside its invocation awaits review in T3", () => {
  // Arrange
  const overdue: RunBlock = {
    ...recorded("inv-1/tag", "working"),
    templateBlockId: "tag",
    invocationId: "inv-1",
    progressOverdue: true,
  };
  const invocation = subflowInvocation("inv-1", 1, 1, { state: "active", blocks: [overdue] });
  const detail = subflowDetail(
    [subflowPlacement("release", "Release")],
    [agentBlock("tag", "Tag", ["Tagged"])],
    {
      blocks: [recorded("release", "working"), overdue],
      subflows: [placementSummary("release", invocation, 1)],
      activations: [activation("tag-1", "inv-1/tag", 2, "start:inv-1/tag")],
    },
  );

  // Act
  const top = progressTimeline(detail);
  const inner = progressTimeline(subflowRun(detail, invocation));

  // Assert
  expect(top).toMatchObject([{ key: "subflow:inv-1", attention: "needs-input" }]);
  expect(inner).toMatchObject([{ key: "agent:tag-1", attention: "needs-input" }]);
});

const wire = (sourceBlockId: string, exitId: string, targetBlockId: string) => ({
  sourceBlockId,
  exitId,
  targetBlockId,
});

function wired(
  blocks: readonly FlowBlock[],
  connections: RunDetail["definitions"]["flow"]["graph"]["connections"],
  change: Partial<RunDetail>,
): RunDetail {
  const base = run(blocks, change);
  return {
    ...base,
    definitions: {
      ...base.definitions,
      flow: {
        ...base.definitions.flow,
        graph: { ...base.definitions.flow.graph, connections: [...connections] },
      },
    },
  };
}

const forwardedJoin = (blockId: string): RunDetail["joins"][number] => ({
  blockId,
  round: 2,
  sources: 2,
  arrived: 0,
  queued: 0,
  latest: { round: 1, outcome: "forwarded", at: at(0) },
});

it("a Join every source of which arrived from one parallel branch stays in that branch while a converging Join stays outside", () => {
  // Arrange
  const detail = wired(
    [
      agentBlock("plan", "Plan", ["Done"]),
      agentBlock("a", "Build", ["Done"]),
      agentBlock("b", "Docs", ["Done"]),
      agentBlock("x", "Backend", ["Done"]),
      agentBlock("y", "Frontend", ["Done"]),
      joinBlock("inner", "Build merge"),
      agentBlock("after", "Verify", ["Done"]),
      joinBlock("all", "Final merge"),
      agentBlock("ship", "Ship", ["Done"]),
    ],
    [
      wire("plan", "done", "a"),
      wire("plan", "done", "b"),
      wire("a", "done", "x"),
      wire("a", "done", "y"),
      wire("x", "done", "inner"),
      wire("y", "done", "inner"),
      wire("inner", "output", "after"),
      wire("after", "done", "all"),
      wire("b", "done", "all"),
      wire("all", "output", "ship"),
    ],
    {
      activations: [
        activation("plan-1", "plan", 1, "start:plan"),
        activation("a-1", "a", 3, "report:report-plan-1/recipient:a"),
        activation("b-1", "b", 3, "report:report-plan-1/recipient:b"),
        activation("x-1", "x", 5, "report:report-a-1/recipient:x"),
        activation("y-1", "y", 5, "report:report-a-1/recipient:y"),
        activation("after-1", "after", 9, "join:round-inner/recipient:after"),
        activation("ship-1", "ship", 12, "join:round-all/recipient:ship"),
      ],
      reports: [
        report("plan-1", "plan", 2, "done"),
        report("a-1", "a", 4, "done"),
        report("b-1", "b", 4, "done"),
        report("x-1", "x", 6, "done"),
        report("y-1", "y", 7, "done"),
        report("after-1", "after", 10, "done"),
      ],
      intents: [
        intent("x-inner", "inner", { reportId: "report-x-1", sourceBlockId: "x" }),
        intent("y-inner", "inner", { reportId: "report-y-1", sourceBlockId: "y" }),
        intent("b-all", "all", { reportId: "report-b-1", sourceBlockId: "b" }),
        intent("after-all", "all", { reportId: "report-after-1", sourceBlockId: "after" }),
      ],
      joins: [forwardedJoin("inner"), forwardedJoin("all")],
      events: [
        runEvent(1, "join-round-forwarded", "inner", 8, {
          causeId: "round-inner",
          join: { round: 1 },
        }),
        runEvent(2, "join-round-forwarded", "all", 11, {
          causeId: "round-all",
          join: { round: 1 },
        }),
      ],
    },
  );

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:plan-1" },
    {
      kind: "parallel",
      key: "parallel:agent:plan-1",
      branches: [
        [
          { key: "agent:a-1" },
          { kind: "parallel", branches: [[{ key: "agent:x-1" }], [{ key: "agent:y-1" }]] },
          { kind: "join", key: "join:inner:1", arrived: 2, sources: 2 },
          { key: "agent:after-1" },
        ],
        [{ key: "agent:b-1" }],
      ],
    },
    { kind: "join", key: "join:all:1", arrived: 2, sources: 2 },
    { key: "agent:ship-1" },
  ]);
  expect(rows).toHaveLength(4);
});

it("a converging Join that so far has arrivals from one branch only stays outside the parallel group", () => {
  // Arrange
  const detail = wired(
    [
      agentBlock("plan", "Plan", ["Done"]),
      agentBlock("a", "Build", ["Done"]),
      agentBlock("b", "Docs", ["Done"]),
      joinBlock("all", "Merge"),
    ],
    [
      wire("plan", "done", "a"),
      wire("plan", "done", "b"),
      wire("a", "done", "all"),
      wire("b", "done", "all"),
    ],
    {
      blocks: [recorded("b", "working"), recorded("all", "waiting")],
      activations: [
        activation("plan-1", "plan", 1, "start:plan"),
        activation("a-1", "a", 3, "report:report-plan-1/recipient:a"),
        activation("b-1", "b", 3, "report:report-plan-1/recipient:b"),
      ],
      reports: [report("plan-1", "plan", 2, "done"), report("a-1", "a", 4, "done")],
      intents: [intent("a-all", "all", { reportId: "report-a-1", sourceBlockId: "a" })],
      joins: [{ blockId: "all", round: 1, sources: 2, arrived: 1, queued: 0, latest: null }],
      events: [runEvent(1, "handoff-created", "all", 5, { causeId: "a-all" })],
    },
  );

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:plan-1" },
    { kind: "parallel", branches: [[{ key: "agent:a-1" }], [{ key: "agent:b-1" }]] },
    { kind: "join", key: "join:all:1", arrived: 1, sources: 2 },
  ]);
  expect(rows).toHaveLength(3);
});

const conditionBlock = (id: string, name: string): FlowBlock => ({
  id,
  name,
  position: { x: 0, y: 0 },
  kind: "condition",
  rules: [],
  otherwise: { id: "otherwise" },
});

function branchesIntoCondition(intents: RunDetail["intents"]): RunDetail {
  return wired(
    [
      agentBlock("plan", "Plan", ["Done"]),
      agentBlock("a", "Build", ["Done"]),
      agentBlock("b", "Docs", ["Done"]),
      conditionBlock("gate", "Gate"),
    ],
    [
      wire("plan", "done", "a"),
      wire("plan", "done", "b"),
      wire("a", "done", "gate"),
      wire("b", "done", "gate"),
    ],
    {
      activations: [
        activation("plan-1", "plan", 1, "start:plan"),
        activation("a-1", "a", 3, "report:report-plan-1/recipient:a"),
        activation("b-1", "b", 4, "report:report-plan-1/recipient:b"),
      ],
      reports: [
        report("plan-1", "plan", 2, "done"),
        report("a-1", "a", 5, "done"),
        report("b-1", "b", 5, "done"),
      ],
      intents,
      events: [
        runEvent(1, "condition-selected", "gate", 6, {
          causeId: "arrival-1",
          condition: { arrivalNumber: 1, outputId: "otherwise" },
        }),
      ],
    },
  );
}

it("a Condition visit wired from Blocks in different branches is not attached to either when no Handoff tells which", () => {
  // Arrange
  const detail = branchesIntoCondition([]);

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:plan-1" },
    { kind: "parallel", branches: [[{ key: "agent:a-1" }], [{ key: "agent:b-1" }]] },
    { kind: "visit", key: "condition:arrival-1" },
  ]);
  expect(rows).toHaveLength(3);
});

it("a Condition visit stays in the branch its Handoffs all came from", () => {
  // Arrange
  const detail = branchesIntoCondition([
    intent("a-gate", "gate", { reportId: "report-a-1", sourceBlockId: "a" }),
  ]);

  // Act
  const rows = progressTimeline(detail);

  // Assert
  expect(rows).toMatchObject([
    { key: "agent:plan-1" },
    {
      kind: "parallel",
      branches: [[{ key: "agent:a-1" }, { key: "condition:arrival-1" }], [{ key: "agent:b-1" }]],
    },
  ]);
  expect(rows).toHaveLength(2);
});

it("a Subflow's own Run view points a Condition's source check at that visit's block", () => {
  // Arrange
  const visit = subflowInvocation("inv-1", 1, 2, {
    blocks: [
      { ...recorded("inv-1/tag", "finished"), templateBlockId: "tag", invocationId: "inv-1" },
      { ...recorded("inv-1/gate", "finished"), templateBlockId: "gate", invocationId: "inv-1" },
    ],
  });
  const gate = (id: string, blockId: string): FlowBlock => ({
    id,
    name: "Gate",
    position: { x: 0, y: 0 },
    kind: "condition",
    rules: [
      checkedRule("tagged", "Tagged", [
        { kind: "source", operator: "is", blockId, exitId: "tagged" },
      ]),
    ],
    otherwise: { id: "otherwise" },
  });
  const detail = subflowDetail(
    [subflowPlacement("release", "Release")],
    [agentBlock("tag", "Tag", ["Tagged"]), gate("gate", "tag")],
    { subflows: [placementSummary("release", visit, 1)] },
  );

  // Act
  const inner = subflowRunWithSources(detail, visit);

  // Assert
  expect(inner.definitions.flow.graph.blocks[1]).toStrictEqual(gate("inv-1/gate", "inv-1/tag"));
});
