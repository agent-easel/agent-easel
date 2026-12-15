import type {
  FlowBlock,
  FlowDraft,
  FlowEnding,
  FlowGraph,
  RunActivation,
  RunAttention,
  RunBlock,
  RunDetail,
  RunPullRequest,
  RunWorkerRepository,
  SubflowInvocation,
  SubflowInvocationPath,
  SubflowPlacementSummary,
} from "@agent-easel/contracts";

const AT = "2026-12-06T13:02:00.000Z";

export const atMinute = (minute: number) =>
  `2026-12-06T13:${String(minute).padStart(2, "0")}:00.000Z`;

const position = { x: 0, y: 0 };

const MERGED: FlowEnding = {
  id: "merged",
  name: "Fix merged",
  description: "",
  output: "optional",
  outputDescription: "the branch that merged",
};

export const agentBlock = (
  id: string,
  name: string,
  exits: readonly string[] = ["done"],
): FlowBlock => ({
  id,
  name,
  position,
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

export const attentionMatter = (
  kind: RunAttention["kind"],
  overrides: Partial<RunAttention> = {},
): RunAttention => ({
  id: `matter-${kind}`,
  runId: "run",
  taskTitle: "Task",
  blockId: "worker",
  blockName: "Entry worker",
  executionId: "execution",
  kind,
  nativeRequestId: null,
  occurrenceId: null,
  link: null,
  freshness: "fresh",
  appearedAt: atMinute(10),
  settledAt: null,
  settlementReason: null,
  message: null,
  ...overrides,
});

export const subflowBlock = (id: string, name: string, flowId: string): FlowBlock => ({
  id,
  name,
  position,
  kind: "subflow",
  flowId,
});

export const graph = (
  blocks: readonly FlowBlock[],
  connections: FlowGraph["connections"] = [],
  endings: readonly FlowEnding[] = [MERGED],
): FlowGraph => ({
  blocks: [...blocks],
  connections,
  flowInput: { position, targetBlockIds: blocks.slice(0, 1).map((block) => block.id) },
  finish: { position, endings: [...endings] },
});

export const draft = (
  id: string,
  name: string,
  flowGraph: FlowGraph,
): Omit<FlowDraft, "readiness" | "projectId"> => ({
  id,
  name,
  revision: 1,
  createdAt: AT,
  updatedAt: AT,
  graph: flowGraph,
  workspace: { mode: "checkout" },
});

export const runBlock = (blockId: string, name: string, state: RunBlock["state"]): RunBlock => ({
  blockId,
  name,
  state,
  threadId: null,
  executionId: null,
  link: null,
  engineStatus: null,
  reportStatus: null,
  workingMessage: null,
  progressOverdue: false,
  workerFinished: false,
  problem: null,
  pendingRequestCount: null,
  observedAt: null,
  freshness: "fresh",
  recovery: null,
});

export const activated = (
  id: string,
  blockId: string,
  cause: string,
  createdAt: string,
): RunActivation => ({
  id,
  blockId,
  cause,
  phase: "reported",
  problem: null,
  createdAt,
  delegation: { requestKey: id, inputFingerprint: id, state: "accepted" },
});

export const invocation = (
  id: string,
  number: number,
  placementBlockId: string,
  flowId: string,
  overrides: Partial<SubflowInvocation> = {},
): SubflowInvocation => ({
  id,
  number,
  flowId,
  placementBlockId,
  parentInvocationId: null,
  state: "active",
  input: "Review the change",
  carriesStartImages: false,
  arrivedAt: atMinute(40),
  completedAt: null,
  blocks: [],
  stops: [],
  ending: null,
  ...overrides,
});

export const placement = (
  blockId: string,
  templateBlockId: string,
  defaultInvocation: SubflowPlacementSummary["defaultInvocation"],
  total: number,
  parentInvocationId: string | null = null,
): SubflowPlacementSummary => ({
  blockId,
  templateBlockId,
  parentInvocationId,
  total,
  queued: 0,
  defaultInvocation,
});

export const invocationPath = (
  invocationValue: SubflowInvocation,
  placements: readonly SubflowPlacementSummary[] = [],
  ancestors: readonly SubflowInvocation[] = [],
): SubflowInvocationPath => ({
  joins: [],
  ancestors,
  invocation: invocationValue,
  placements,
});

export const pullRequest = (
  number: number,
  state: RunPullRequest["state"] = "merged",
): RunPullRequest => ({
  host: "github.com",
  repository: "agent-easel/agent-easel",
  number,
  url: `https://github.com/agent-easel/agent-easel/pull/${number}`,
  state,
});

export const repository = (
  blockId: string,
  blockName: string,
  branch: string | null,
  pullRequests: readonly RunPullRequest[],
): RunWorkerRepository => ({
  blockId,
  blockName,
  threadId: `thread-${blockId}`,
  branch,
  pullRequests,
  updatedAt: AT,
  freshness: "fresh",
});

export const result = (
  endingName: string,
  output: string | null,
  overrides: Partial<RunDetail["result"]> = {},
) => ({
  endingId: MERGED.id,
  endingName,
  output,
  outputMissing: false,
  sourceBlockId: "worker",
  exitId: "done",
  authorBlockId: "worker",
  origin: null,
  deliveryId: "delivery",
  acceptedAt: atMinute(55),
  ...overrides,
});

export function detailRun(overrides: Partial<RunDetail> = {}): RunDetail {
  return {
    id: "run",
    origin: null,
    number: 171,
    title: "Diagnostic log export",
    titleProvenance: "automatic",
    titleGeneration: null,
    lifecycle: "active",
    task: { id: "task", title: "Task", projectId: "project" },
    flowId: "flow",
    flowName: "Spec → Ship",
    repositories: [],
    startedAt: AT,
    input: "Add a diagnostic log export to Settings.",
    segments: [{ type: "text", text: "Add a diagnostic log export to Settings." }],
    images: [],
    gateOpen: true,
    result: null,
    settlement: null,
    generation: 1,
    definitions: {
      flow: draft("flow", "Spec → Ship", graph([agentBlock("worker", "Entry worker")])),
      agents: [],
    },
    currentFlowRevision: 1,
    workspace: { mode: "checkout" },
    coordinationActions: { questionReplies: [] },
    runCoordinator: null,
    blocks: [runBlock("worker", "Entry worker", "working")],
    executions: [],
    activations: [],
    threadBindings: [],
    reports: [],
    recoveries: [],
    humanOccurrences: [],
    waitArrivals: [],
    continuationVisits: [],
    conditions: [],
    joins: [],
    attention: [],
    intents: [],
    rootWork: [],
    events: [],
    ...overrides,
  };
}
