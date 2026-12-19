import type { RunAttentionMatter, RunNavigationEntry } from "@agent-easel/contracts";

export const NOW = "2026-11-08T12:00:00.000Z";

export function minutesAgo(minutes: number, now = NOW) {
  return new Date(new Date(now).getTime() - minutes * 60_000).toISOString();
}

export function daysAgo(days: number, now = NOW) {
  return minutesAgo(days * 24 * 60, now);
}

const blockNames: Record<string, string> = { designer: "Designer asks", reviewer: "Reviewer" };

function matter(blockId: string, kind: RunAttentionMatter["kind"]): RunAttentionMatter {
  return {
    id: `${blockId}-${kind}`,
    kind,
    presentation: kind === "human" ? "needs-input" : "problem",
    blockId,
    blockName: blockNames[blockId] ?? blockId,
    occurrenceId: null,
    nativeRequestId: null,
    pendingRequestCount: null,
  };
}

const attentionOf = (matters: readonly RunAttentionMatter[]) => ({
  needsInput: matters.some((item) => item.presentation === "needs-input"),
  problem: matters.some((item) => item.presentation === "problem"),
  matters,
});

const blocksWith = (
  state: RunNavigationEntry["blocks"][number]["state"],
  workingMessage: string | null,
) => [{ state, freshness: "fresh" as const, workingMessage }];

export function runRow(overrides: Partial<RunNavigationEntry> = {}): RunNavigationEntry {
  return {
    id: "run",
    number: 171,
    title: "Diagnostic log export",
    titleProvenance: "automatic",
    titleGeneration: null,
    createdAt: minutesAgo(60),
    creationKey: "run",
    lastActivityAt: minutesAgo(60),
    flowName: "Spec → Ship",
    origin: null,
    repositories: [],
    boundBranch: null,
    result: null,
    flowHasEndings: true,
    project: {
      id: "project",
      title: "Atlas demo",
      workspaceRoot: "/atlas",
      availability: "available",
    },
    lifecycle: "active",
    settlement: null,
    settledCycle: null,
    settledReason: null,
    endingName: null,
    pendingWork: false,
    blocks: blocksWith("working", null),
    presentation: { snoozed: false, woke: false },
    attention: { needsInput: false, problem: false, matters: [] },
    steps: {
      items: [
        { blockId: "spec", name: "Spec", state: "finished" },
        { blockId: "ship", name: "Ship", state: "working" },
      ],
      end: { state: "open" },
    },
    ...overrides,
  };
}

export const needsInputRow = (overrides: Partial<RunNavigationEntry> = {}) =>
  runRow({
    id: "needs-input",
    number: 172,
    title: "Mobile AgentEasel — design variants",
    flowName: "Design prototype",
    lastActivityAt: minutesAgo(4),
    blocks: blocksWith("waiting", null),
    attention: attentionOf([matter("designer", "human")]),
    ...overrides,
  });

export const problemRow = (overrides: Partial<RunNavigationEntry> = {}) =>
  runRow({
    id: "problem",
    number: 169,
    title: "Hydrate default provider instances",
    flowName: "Bug fix",
    lastActivityAt: minutesAgo(60 * 20),
    blocks: blocksWith("working", "Retrying the failed provider check."),
    attention: attentionOf([matter("reviewer", "missing-report")]),
    ...overrides,
  });

export const workingRow = (overrides: Partial<RunNavigationEntry> = {}) =>
  runRow({
    id: "working",
    lastActivityAt: minutesAgo(60),
    blocks: blocksWith("working", "Opened PR #42; waiting for its CI checks."),
    ...overrides,
  });

export const askedInT3Row = (overrides: Partial<RunNavigationEntry> = {}) =>
  runRow({
    id: "asked-in-t3",
    number: 173,
    title: "Agent asked about empty-state wording",
    flowName: "Ending optional",
    lastActivityAt: minutesAgo(3),
    blocks: blocksWith("working", "Which label should the button use?"),
    attention: { needsInput: true, problem: false, matters: [] },
    ...overrides,
  });

export const settledRow = (output: string | null, overrides: Partial<RunNavigationEntry> = {}) =>
  runRow({
    id: "settled",
    number: 170,
    title: "Allow clipboard writes from main frame",
    flowName: "Bug fix",
    lifecycle: "settled",
    settledCycle: 1,
    settledReason: "finish",
    endingName: "Delivered",
    lastActivityAt: minutesAgo(180),
    blocks: [],
    result: { endingName: "Delivered", outputMissing: output === null },
    ...overrides,
  });
