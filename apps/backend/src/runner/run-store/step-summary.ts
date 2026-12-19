import type {
  FlowGraph,
  RunAttentionFlags,
  RunAttentionMatter,
  RunBlock,
  RunJoinMark,
  RunLifecycle,
  RunStep,
  RunStepAttentionOwner,
  RunStepEnd,
  RunStepSummary,
  SubflowInvocationState,
} from "@agent-easel/contracts";
import { joinSlots } from "@agent-easel/domain-validation";
import { reachableBlocks } from "@agent-easel/flow-layout";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { readFlowRevision } from "../../flow-revisions.ts";
import { latestSetMemo } from "../../latest-set-memo.ts";

type StepPlan = readonly (
  | { readonly kind: "step"; readonly blockId: string; readonly name: string }
  | {
      readonly kind: "join";
      readonly blockId: string;
      readonly name: string;
      readonly sources: ReadonlySet<string>;
    }
)[];

function stepPlan(graph: FlowGraph): StepPlan {
  return reachableBlocks(graph).flatMap((block): StepPlan[number][] => {
    if (block.kind === "condition") return [];
    if (block.kind === "join")
      return [
        {
          kind: "join",
          blockId: block.id,
          name: block.name,
          sources: new Set(joinSlots(graph, block.id).map((slot) => slot.sourceBlockId)),
        },
      ];
    return [{ kind: "step", blockId: block.id, name: block.name }];
  });
}

type OpenState = "waiting" | "working" | "needsInput" | "problem";
const URGENCY: Record<OpenState, number> = { waiting: 1, working: 2, needsInput: 3, problem: 4 };

interface Open {
  readonly state: OpenState;
  readonly owned: boolean;
  readonly blockId: string | null;
  readonly path: readonly string[];
}

interface BlockRow {
  readonly run_id: string;
  readonly block_id: string;
  readonly name: string;
  readonly state: RunBlock["state"];
  readonly invocation_id: string | null;
}

interface InvocationRow {
  readonly id: string;
  readonly run_id: string;
  readonly parent_id: string | null;
  readonly placement_block_id: string;
  readonly number: number;
  readonly state: SubflowInvocationState;
}

export interface StepRun {
  readonly id: string;
  readonly flowRevisionId: string;
  readonly flowHasEndings: boolean;
  readonly resultRecorded: boolean;
  readonly lifecycle: Exclude<RunLifecycle, "archived">;
  readonly settling: boolean;
  readonly settledReason: "automatic" | "manual" | "finish" | null;
  readonly attention: RunAttentionFlags;
  readonly matters: readonly Pick<RunAttentionMatter, "blockId" | "presentation">[];
  readonly reviews: ReadonlySet<string>;
}

function groupBy<T>(rows: readonly T[], by: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(by(row)) ?? [];
    group.push(row);
    groups.set(by(row), group);
  }
  return groups;
}

function inRun<T>(byRun: Map<string, Map<string, T>>, runId: string) {
  const map = byRun.get(runId) ?? new Map<string, T>();
  byRun.set(runId, map);
  return map;
}

function endState(run: StepRun): RunStepEnd {
  if (run.resultRecorded) return "reached";
  if (run.lifecycle !== "settled") return "open";
  return run.settledReason === "manual" ? "settledManually" : "noResult";
}

const CLOSED_STATE: Record<RunBlock["state"], RunStep["state"]> = {
  finished: "finished",
  "pass-through": "finished",
  stopped: "stopped",
  "not-started": "notReached",
  error: "notReached",
  working: "notReached",
  sent: "notReached",
  waiting: "notReached",
};

function closedInvocationState(invocations: readonly InvocationRow[]): RunStep["state"] {
  const latest = invocations.reduce<InvocationRow | undefined>(
    (last, invocation) => (!last || invocation.number > last.number ? invocation : last),
    undefined,
  );
  if (!latest) return "notReached";
  return latest.state === "cancelled" ? "stopped" : "finished";
}

interface RunRows {
  readonly blocks: readonly BlockRow[];
  readonly invocations: readonly InvocationRow[];
  readonly visits: ReadonlyMap<string, number>;
  readonly arrivals: ReadonlyMap<string, ReadonlySet<string>>;
}

function subflowTree(rows: RunRows) {
  const names = new Map(rows.blocks.map((block) => [block.block_id, block.name]));
  const byId = new Map(rows.invocations.map((invocation) => [invocation.id, invocation]));
  const ancestry = (invocationId: string) => {
    const chain: InvocationRow[] = [];
    for (let id: string | null = invocationId; id !== null;) {
      const invocation = byId.get(id);
      if (!invocation) break;
      chain.unshift(invocation);
      id = invocation.parent_id;
    }
    return chain;
  };
  return (invocationId: string) => {
    const chain = ancestry(invocationId);
    const [root, ...nested] = chain;
    return {
      top: root?.placement_block_id,
      chain: chain.map((invocation) => invocation.id),
      placements: nested.map((invocation) => names.get(invocation.placement_block_id) ?? ""),
    };
  };
}

const STORED_OPEN: Record<RunBlock["state"], OpenState | null> = {
  error: "problem",
  working: "working",
  sent: "working",
  waiting: "waiting",
  finished: null,
  "pass-through": null,
  stopped: null,
  "not-started": null,
};

function blockOpen(
  run: StepRun,
  matters: readonly Pick<RunAttentionMatter, "presentation">[],
  block: BlockRow,
): Pick<Open, "state" | "owned"> | null {
  if (matters.some((matter) => matter.presentation === "problem"))
    return { state: "problem", owned: true };
  const needsInput =
    matters.some((matter) => matter.presentation === "needs-input") ||
    run.reviews.has(block.block_id);
  if (needsInput && run.lifecycle === "active" && !run.settling)
    return { state: "needsInput", owned: true };
  const stored = STORED_OPEN[block.state];
  return stored && { state: stored, owned: false };
}

type Placed = { readonly top: string; readonly open: Open; readonly chain: readonly string[] };

function openBlocks(run: StepRun, rows: RunRows, locate: ReturnType<typeof subflowTree>) {
  const matters = groupBy(
    run.matters.filter((matter) => matter.blockId !== null),
    (matter) => matter.blockId!,
  );
  return rows.blocks.flatMap((block): Placed[] => {
    const open = blockOpen(run, matters.get(block.block_id) ?? [], block);
    if (!open) return [];
    if (block.invocation_id === null)
      return [{ top: block.block_id, open: { ...open, blockId: null, path: [] }, chain: [] }];
    const { top, chain, placements } = locate(block.invocation_id);
    const path = [...placements, block.name];
    return top === undefined
      ? []
      : [{ top, open: { ...open, blockId: block.block_id, path }, chain }];
  });
}

function idleInvocations(
  rows: RunRows,
  locate: ReturnType<typeof subflowTree>,
  busy: ReadonlySet<string>,
) {
  return rows.invocations.flatMap((invocation): Placed[] => {
    const running = invocation.state === "active" || invocation.state === "stopping";
    if (!(running || invocation.state === "queued") || busy.has(invocation.id)) return [];
    const { top, placements } = locate(invocation.id);
    if (top === undefined) return [];
    const blockId = invocation.parent_id === null ? null : invocation.placement_block_id;
    const state = running ? "working" : "waiting";
    return [{ top, open: { state, owned: false, blockId, path: placements }, chain: [] }];
  });
}

function openSteps(run: StepRun, rows: RunRows) {
  const locate = subflowTree(rows);
  const blocks = openBlocks(run, rows, locate);
  const busy = new Set(blocks.flatMap((placed) => placed.chain));
  return groupBy([...blocks, ...idleInvocations(rows, locate, busy)], (placed) => placed.top);
}

const mostUrgent = (opens: readonly Open[]) =>
  opens.reduce<Open | undefined>(
    (most, open) => (!most || URGENCY[open.state] > URGENCY[most.state] ? open : most),
    undefined,
  );

function joinMark(
  item: Extract<StepPlan[number], { kind: "join" }>,
  arrivals: ReadonlySet<string> | undefined,
): RunJoinMark[] {
  const arrived = [...(arrivals ?? [])].filter((source) => item.sources.has(source)).length;
  if (!arrived) return [];
  const { blockId, name } = item;
  return [{ blockId, name, state: "joinWaiting", arrived, expected: item.sources.size }];
}

function closedStepState(
  run: StepRun,
  rows: RunRows,
  step: { readonly blockId: string; readonly first: boolean },
  placed: readonly InvocationRow[],
) {
  const entered =
    rows.invocations.length > 0 || rows.blocks.some((block) => block.state !== "not-started");
  if (step.first && run.lifecycle === "active" && !run.settling && !entered) return "working";
  if (placed.length) return closedInvocationState(placed);
  const stored = rows.blocks.find((block) => block.block_id === step.blockId);
  return stored ? CLOSED_STATE[stored.state] : "notReached";
}

function stepItem(
  run: StepRun,
  rows: RunRows,
  item: { readonly blockId: string; readonly name: string; readonly first: boolean },
  open: { readonly urgent: Open | undefined; readonly named: Open | undefined },
): RunStep {
  const placed = rows.invocations.filter(
    (invocation) => invocation.parent_id === null && invocation.placement_block_id === item.blockId,
  );
  const visits = rows.visits.get(item.blockId) ?? 0;
  const { urgent, named } = open;
  const innerVisits = named?.blockId ? (rows.visits.get(named.blockId) ?? 0) : 0;
  const queued = placed.filter((invocation) => invocation.state === "queued").length;
  return {
    blockId: item.blockId,
    name: item.name,
    state: urgent?.state ?? closedStepState(run, rows, item, placed),
    ...(visits > 1 ? { visits } : {}),
    ...(named?.path.length
      ? { inner: { path: named.path, ...(innerVisits > 1 ? { visits: innerVisits } : {}) } }
      : {}),
    ...(queued ? { queued } : {}),
  };
}

type Owner = {
  readonly blockId: string;
  readonly state: RunStepAttentionOwner["state"];
  readonly open: Open;
};

function attentionOwner(
  run: StepRun,
  plan: StepPlan,
  opens: ReadonlyMap<string, readonly Placed[]>,
): Owner | undefined {
  const owner = (state: RunStepAttentionOwner["state"]) => {
    for (const item of plan) {
      if (item.kind !== "step") continue;
      const owned = opens.get(item.blockId)?.find(({ open }) => open.owned && open.state === state);
      if (owned) return { blockId: item.blockId, state, open: owned.open };
    }
    return undefined;
  };
  return (
    (run.attention.problem ? owner("problem") : undefined) ??
    (run.attention.needsInput ? owner("needsInput") : undefined)
  );
}

function summarize(run: StepRun, plan: StepPlan, rows: RunRows): RunStepSummary {
  const opens = openSteps(run, rows);
  const owner = attentionOwner(run, plan, opens);
  const firstStep = plan.find((item) => item.kind === "step")?.blockId;
  const items = plan.flatMap((item): (RunStep | RunJoinMark)[] => {
    if (item.kind === "join") return joinMark(item, rows.arrivals.get(item.blockId));
    const urgent = mostUrgent((opens.get(item.blockId) ?? []).map((placed) => placed.open));
    const named = owner?.blockId === item.blockId ? owner.open : urgent;
    return [stepItem(run, rows, { ...item, first: item.blockId === firstStep }, { urgent, named })];
  });
  const index = owner ? items.findIndex((item) => item.blockId === owner.blockId) : -1;
  return {
    items,
    end: run.flowHasEndings ? { state: endState(run) } : null,
    ...(owner && index >= 0 ? { attentionOwner: { index, state: owner.state } } : {}),
  };
}

export function stepSummaries() {
  const readPlans = latestSetMemo<string, StepPlan>();
  return Effect.fnUntraced(function* (sql: SqlClient.SqlClient, runs: readonly StepRun[]) {
    const plans = yield* readPlans(new Set(runs.map((run) => run.flowRevisionId)), (revisionId) =>
      readFlowRevision(sql, revisionId).pipe(Effect.map((revision) => stepPlan(revision.graph))),
    );
    const blocks = groupBy(
      yield* sql<BlockRow>`SELECT b.run_id,b.block_id,b.name,b.state,b.invocation_id
        FROM run_blocks b JOIN runs r ON r.id=b.run_id WHERE r.archived_at IS NULL ORDER BY b.rowid`,
      (row) => row.run_id,
    );
    const invocations = groupBy(
      yield* sql<InvocationRow>`SELECT i.id,i.run_id,i.parent_id,i.placement_block_id,i.number,i.state
        FROM subflow_invocations i JOIN runs r ON r.id=i.run_id WHERE r.archived_at IS NULL ORDER BY i.rowid`,
      (row) => row.run_id,
    );
    const visits = new Map<string, Map<string, number>>();
    for (const row of yield* sql<{
      run_id: string;
      block_id: string;
      visits: number;
    }>`SELECT v.run_id,v.block_id,COUNT(*) AS visits FROM (
        SELECT run_id,block_id FROM run_activations
        UNION ALL SELECT run_id,block_id FROM human_occurrences
        UNION ALL SELECT run_id,block_id FROM wait_arrivals
        UNION ALL SELECT run_id,placement_block_id AS block_id FROM subflow_invocations
      ) v JOIN runs r ON r.id=v.run_id WHERE r.archived_at IS NULL GROUP BY v.run_id,v.block_id`)
      inRun(visits, row.run_id).set(row.block_id, row.visits);
    const arrivals = new Map<string, Map<string, Set<string>>>();
    for (const row of yield* sql<{
      run_id: string;
      block_id: string;
      source_block_id: string;
    }>`SELECT DISTINCT j.run_id,j.block_id,j.source_block_id FROM join_arrivals j JOIN runs r ON r.id=j.run_id
        WHERE r.archived_at IS NULL AND j.round_id IS NULL AND j.cancelled_at IS NULL`) {
      const joins = inRun(arrivals, row.run_id);
      joins.set(row.block_id, (joins.get(row.block_id) ?? new Set()).add(row.source_block_id));
    }
    return new Map(
      runs.map((run): [string, RunStepSummary] => [
        run.id,
        summarize(run, plans.get(run.flowRevisionId)!, {
          blocks: blocks.get(run.id) ?? [],
          invocations: invocations.get(run.id) ?? [],
          visits: visits.get(run.id) ?? new Map(),
          arrivals: arrivals.get(run.id) ?? new Map(),
        }),
      ]),
    );
  });
}
