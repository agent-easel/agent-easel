import {
  attentionPresentation,
  awaitsReviewInT3,
  type FlowBlock,
  type JoinSummary,
  type RunAttentionPresentation,
  type RunBlock,
  type RunDetail,
  type SubflowInvocation,
  type SubflowInvocationState,
} from "@agent-easel/contracts";
import { effectiveExits } from "./block-exits.ts";
import { joinSlots } from "./join.ts";

export type ProgressState = "working" | "waiting" | "finished" | "problem" | "stopped";

export interface ProgressExit {
  readonly id: string;
  readonly name: string;
}

interface ProgressBlockRow {
  readonly key: string;
  readonly blockId: string;
  readonly name: string;
  readonly state: ProgressState;
  readonly at: string;
  readonly visit: number;
  readonly attention: RunAttentionPresentation | null;
}

export interface ProgressVisit extends ProgressBlockRow {
  readonly kind: "visit";
  readonly blockKind: Exclude<FlowBlock["kind"], "subflow" | "join">;
  readonly exit: ProgressExit | null;
}

export interface ProgressJoin extends ProgressBlockRow {
  readonly kind: "join";
  readonly round: number;
  readonly arrived: number | null;
  readonly sources: number;
}

export interface ProgressSubflow extends ProgressBlockRow {
  readonly kind: "subflow";
  readonly invocation: { readonly id: string; readonly flowId: string };
  readonly exit: ProgressExit | null;
}

export interface ProgressParallel {
  readonly kind: "parallel";
  readonly key: string;
  readonly at: string;
  readonly branches: readonly (readonly ProgressRow[])[];
}

export type ProgressRow = ProgressVisit | ProgressJoin | ProgressSubflow | ProgressParallel;

type BlockRow = ProgressVisit | ProgressJoin | ProgressSubflow;

type Cause = { readonly start: true } | { readonly key: string } | null;

type Unnumbered<Row> = Row extends BlockRow ? Omit<Row, "visit"> : never;

interface Node {
  readonly row: Unnumbered<BlockRow>;
  readonly cause: Cause;
  readonly sequence?: number;
  readonly visit?: number;
}

const blockStates: Record<RunBlock["state"], ProgressState> = {
  "not-started": "waiting",
  working: "working",
  sent: "working",
  waiting: "waiting",
  finished: "finished",
  "pass-through": "finished",
  error: "problem",
  stopped: "stopped",
};

const humanStates = {
  pending: "waiting",
  answered: "finished",
  withdrawn: "stopped",
  cancelled: "stopped",
} as const satisfies Record<RunDetail["humanOccurrences"][number]["state"], ProgressState>;

const waitStates = {
  pending: "waiting",
  forwarded: "finished",
  cancelled: "stopped",
} as const satisfies Record<RunDetail["waitArrivals"][number]["state"], ProgressState>;

const continuationStates = {
  queued: "waiting",
  sent: "working",
  forwarded: "finished",
  cancelled: "stopped",
} as const satisfies Record<RunDetail["continuationVisits"][number]["state"], ProgressState>;

const subflowStates = {
  queued: "waiting",
  active: "working",
  stopping: "working",
  returned: "finished",
  "nothing-returned": "finished",
  cancelled: "stopped",
} as const satisfies Record<SubflowInvocationState, ProgressState>;

const byTime = (a: { readonly at: string; readonly key: string }, b: typeof a) =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

class Reader {
  readonly blocks: ReadonlyMap<string, FlowBlock>;
  readonly joinRounds = new Map<string, string>();
  readonly run: RunDetail;

  constructor(run: RunDetail) {
    this.run = run;
    this.blocks = new Map(run.definitions.flow.graph.blocks.map((block) => [block.id, block]));
  }

  exit(block: FlowBlock, exitId: string | null): ProgressExit | null {
    if (exitId === null) return null;
    const exit = effectiveExits(block, this.run.definitions.agents).find(
      (item) => item.id === exitId,
    );
    if (exit && !exit.name) return null;
    return { id: exitId, name: exit?.name ?? exitId };
  }

  sourceCause(kind: string, id: string): Cause {
    switch (kind) {
      case "report": {
        const activationId = this.run.reports.find((item) => item.id === id)?.activationId;
        return activationId ? { key: `agent:${activationId}` } : null;
      }
      case "human":
      case "wait":
      case "condition":
      case "subflow":
        return { key: `${kind}:${id}` };
      case "pass":
        return { key: `continuation:${id}` };
      case "join": {
        const key = this.joinRounds.get(id);
        return key ? { key } : null;
      }
      default:
        return null;
    }
  }

  activationCause(cause: string): Cause {
    if (cause.startsWith("start:")) return { start: true };
    const match = /^([a-z]+):([^/]+)\//.exec(cause);
    return match ? this.sourceCause(match[1]!, match[2]!) : null;
  }

  intentCause(intentId: string): Cause {
    const intent = this.run.intents.find((item) => item.id === intentId);
    if (!intent) return null;
    if (intent.reportId) return this.sourceCause("report", intent.reportId);
    if (intent.occurrenceId) return { key: `human:${intent.occurrenceId}` };
    if (intent.waitArrivalId) return { key: `wait:${intent.waitArrivalId}` };
    if (intent.conditionArrivalId) return { key: `condition:${intent.conditionArrivalId}` };
    if (intent.subflowReturn) return { key: `subflow:${intent.subflowReturn.invocationId}` };
    return null;
  }

  agentNodes(): Node[] {
    const latest = new Map<string, RunDetail["activations"][number]>();
    for (const activation of this.run.activations) {
      const current = latest.get(activation.blockId);
      if (!current || current.createdAt <= activation.createdAt)
        latest.set(activation.blockId, activation);
    }
    return this.run.activations.flatMap((activation) => {
      const block = this.blocks.get(activation.blockId);
      if (!block) return [];
      const report = this.run.reports.find(
        (item) => item.activationId === activation.id && item.status === "finished",
      );
      const recorded = this.run.blocks.find((item) => item.blockId === activation.blockId);
      const state: ProgressState =
        latest.get(activation.blockId) === activation && recorded
          ? blockStates[recorded.state]
          : activation.problem
            ? "problem"
            : "finished";
      return [
        {
          row: {
            kind: "visit",
            key: `agent:${activation.id}`,
            blockId: block.id,
            blockKind: "agent",
            name: block.name,
            state,
            at: activation.createdAt,
            exit: this.exit(block, report?.exitId ?? null),
            attention: null,
          },
          cause: this.activationCause(activation.cause),
        },
      ];
    });
  }

  humanNodes(): Node[] {
    return this.run.humanOccurrences.flatMap((occurrence) => {
      const block = this.blocks.get(occurrence.blockId);
      if (!block) return [];
      return [
        {
          row: {
            kind: "visit",
            key: `human:${occurrence.id}`,
            blockId: block.id,
            blockKind: "human",
            name: block.name,
            state: humanStates[occurrence.state],
            at: occurrence.appearedAt,
            exit: this.exit(block, occurrence.exitId),
            attention: null,
          },
          cause: this.intentCause(occurrence.incomingIntentId),
        },
      ];
    });
  }

  waitNodes(): Node[] {
    return this.run.waitArrivals.flatMap((arrival) => {
      const block = this.blocks.get(arrival.blockId);
      if (!block) return [];
      return [
        {
          row: {
            kind: "visit",
            key: `wait:${arrival.id}`,
            blockId: block.id,
            blockKind: "wait",
            name: block.name,
            state: waitStates[arrival.state],
            at: arrival.startedAt,
            exit: null,
            attention: null,
          },
          cause: this.intentCause(arrival.incomingIntentId),
        },
      ];
    });
  }

  continuationNodes(): Node[] {
    return this.run.continuationVisits.flatMap((visit) => {
      const block = this.blocks.get(visit.blockId);
      if (!block) return [];
      return [
        {
          row: {
            kind: "visit",
            key: `continuation:${visit.id}`,
            blockId: block.id,
            blockKind: block.kind === "notification" ? "notification" : "continuation",
            name: block.name,
            state: continuationStates[visit.state],
            at: visit.arrivedAt,
            exit: null,
            attention: null,
          },
          cause: this.intentCause(visit.incomingIntentId),
        },
      ];
    });
  }

  conditionNodes(): Node[] {
    return this.run.events.flatMap((event) => {
      const block = event.blockId === null ? undefined : this.blocks.get(event.blockId);
      if (!block || !event.condition || event.kind !== "condition-selected") return [];
      return [
        {
          row: {
            kind: "visit",
            key: `condition:${event.causeId ?? event.sequence}`,
            blockId: block.id,
            blockKind: "condition",
            name: block.name,
            state: "finished",
            at: event.observedAt,
            exit: this.exit(block, event.condition.outputId),
            attention: null,
          },
          cause: null,
        },
      ];
    });
  }

  subflowNodes(listed: readonly SubflowInvocation[]): Node[] {
    const invocations = new Map<string, SubflowInvocation>();
    for (const { defaultInvocation } of this.run.subflows ?? [])
      if (defaultInvocation) invocations.set(defaultInvocation.id, defaultInvocation);
    for (const invocation of listed)
      if (!invocations.has(invocation.id)) invocations.set(invocation.id, invocation);
    return [...invocations.values()].flatMap((invocation) => {
      const block = this.blocks.get(invocation.placementBlockId);
      if (block?.kind !== "subflow") return [];
      const ending = invocation.ending;
      return [
        {
          row: {
            kind: "subflow",
            key: `subflow:${invocation.id}`,
            blockId: block.id,
            name: block.name,
            state: subflowStates[invocation.state],
            at: invocation.arrivedAt,
            exit: ending ? { id: ending.endingId, name: ending.endingName } : null,
            attention: null,
            invocation: { id: invocation.id, flowId: invocation.flowId },
          },
          cause: invocation.incomingIntentId ? this.intentCause(invocation.incomingIntentId) : null,
          visit: invocation.number,
        },
      ];
    });
  }

  joinNodes(): Node[] {
    return this.run.joins.flatMap((summary) => {
      const block = this.blocks.get(summary.blockId);
      if (!block) return [];
      const closed = this.closedJoinRounds(summary, block);
      const collecting = this.collectingJoinRound(summary, block, closed);
      return collecting ? [...closed, collecting] : closed;
    });
  }

  closedJoinRounds(summary: JoinSummary, block: FlowBlock): Node[] {
    return this.run.events.flatMap((event) => {
      if (event.blockId !== block.id || !event.join) return [];
      const forwarded = event.kind === "join-round-forwarded";
      if (!forwarded && event.kind !== "join-round-cancelled") return [];
      const key = `join:${block.id}:${event.join.round}`;
      if (event.causeId) this.joinRounds.set(event.causeId, key);
      return [
        {
          row: {
            ...joinRow(block),
            key,
            state: forwarded ? "finished" : "stopped",
            at: event.observedAt,
            round: event.join.round,
            arrived: forwarded ? summary.sources : null,
            sources: summary.sources,
          },
          cause: null,
          sequence: event.sequence,
        },
      ];
    });
  }

  collectingJoinRound(
    summary: JoinSummary,
    block: FlowBlock,
    closed: readonly Node[],
  ): Node | null {
    if (summary.arrived === 0) return null;
    const closedAt = Math.max(-1, ...closed.map((node) => node.sequence ?? -1));
    const firstArrival = this.run.events.find(
      (event) => event.blockId === block.id && event.sequence > closedAt,
    );
    return {
      row: {
        ...joinRow(block),
        key: `join:${block.id}:${summary.round}`,
        state: "waiting",
        at: firstArrival?.observedAt ?? this.run.startedAt,
        round: summary.round,
        arrived: summary.arrived,
        sources: summary.sources,
      },
      cause: null,
    };
  }
}

const joinRow = (block: FlowBlock) =>
  ({ kind: "join", blockId: block.id, name: block.name, attention: null }) as const;

function numbered(nodes: readonly Node[]): Map<string, BlockRow> {
  const counts = new Map<string, number>();
  const rows = new Map<string, BlockRow>();
  for (const node of [...nodes].sort((a, b) => byTime(a.row, b.row))) {
    const { row } = node;
    const visit = node.visit ?? (counts.get(row.blockId) ?? 0) + 1;
    counts.set(row.blockId, visit);
    rows.set(row.key, { ...row, visit });
  }
  return rows;
}

function latestVisits(rows: ReadonlyMap<string, BlockRow>) {
  const latest = new Map<string, BlockRow>();
  for (const row of rows.values())
    if ((latest.get(row.blockId)?.visit ?? 0) < row.visit) latest.set(row.blockId, row);
  return latest;
}

function enclosingSubflow(
  invocationId: string | undefined,
  parents: ReadonlyMap<string, string | null>,
  rows: ReadonlyMap<string, BlockRow>,
) {
  const seen = new Set<string>();
  for (let id = invocationId; id && !seen.has(id); id = parents.get(id) ?? undefined) {
    seen.add(id);
    const row = rows.get(`subflow:${id}`);
    if (row) return row;
  }
  return undefined;
}

function matterVisit(
  matter: RunDetail["attention"][number],
  rows: ReadonlyMap<string, BlockRow>,
  latest: ReadonlyMap<string, BlockRow>,
  parents: ReadonlyMap<string, string | null>,
) {
  if (matter.settledAt || !matter.blockId) return undefined;
  return (
    enclosingSubflow(matter.invocationId, parents, rows) ??
    rows.get(`human:${matter.occurrenceId}`) ??
    latest.get(matter.blockId)
  );
}

function withAttention(
  run: RunDetail,
  rows: ReadonlyMap<string, BlockRow>,
  invocations: readonly SubflowInvocation[],
): BlockRow[] {
  const latest = latestVisits(rows);
  const parents = new Map<string, string | null>();
  for (const invocation of [
    ...invocations,
    ...(run.subflows ?? []).flatMap((placement) => placement.defaultInvocation ?? []),
  ])
    parents.set(invocation.id, invocation.parentInvocationId);
  const marks = new Map<string, RunAttentionPresentation>();
  const mark = (row: BlockRow | undefined, presentation: RunAttentionPresentation) => {
    if (!row || (presentation === "needs-input" && run.settlement)) return;
    if (marks.get(row.key) !== "problem") marks.set(row.key, presentation);
  };
  for (const matter of run.attention)
    mark(matterVisit(matter, rows, latest, parents), attentionPresentation(matter.kind));
  for (const block of run.blocks)
    if (awaitsReviewInT3(block))
      mark(
        latest.get(block.blockId) ?? enclosingSubflow(block.invocationId, parents, rows),
        "needs-input",
      );
  return [...rows.values()].map((row) => ({ ...row, attention: marks.get(row.key) ?? null }));
}

function handoffCauses(
  run: RunDetail,
  reader: Reader,
  rows: ReadonlyMap<string, BlockRow>,
  blockId: string,
): ReadonlySet<string> | null {
  const keys = new Set<string>();
  for (const intent of run.intents) {
    if (intent.blockId !== blockId || intent.targetEndingId !== null || intent.kind !== "handoff")
      continue;
    const cause = reader.intentCause(intent.id);
    if (!cause || "start" in cause || !rows.has(cause.key)) return null;
    keys.add(cause.key);
  }
  return keys.size ? keys : null;
}

function wiredCause(
  run: RunDetail,
  reader: Reader,
  rows: ReadonlyMap<string, BlockRow>,
  row: Pick<BlockRow, "key" | "blockId" | "at">,
): string | null {
  const sources = new Set(
    run.definitions.flow.graph.connections.flatMap((wire) =>
      wire.targetEndingId === undefined && wire.targetBlockId === row.blockId
        ? [wire.sourceBlockId]
        : [],
    ),
  );
  const handoffs = handoffCauses(run, reader, rows, row.blockId);
  const candidates = [...rows.values()].filter(
    (candidate) =>
      sources.has(candidate.blockId) &&
      (!handoffs || handoffs.has(candidate.key)) &&
      candidate.key !== row.key &&
      candidate.at <= row.at,
  );
  if (new Set(candidates.map((candidate) => candidate.blockId)).size !== 1) return null;
  return candidates.sort(byTime).at(-1)!.key;
}

type Causes = ReadonlyMap<string, readonly string[]>;

function arrivalsInto(
  run: RunDetail,
  reader: Reader,
  rows: ReadonlyMap<string, BlockRow>,
  blockId: string,
): readonly string[] | null {
  const keys = handoffCauses(run, reader, rows, blockId);
  if (!keys) return null;
  const arrived = new Set([...keys].map((key) => rows.get(key)!.blockId));
  const slots = joinSlots(run.definitions.flow.graph, blockId);
  return slots.length && slots.every((slot) => arrived.has(slot.sourceBlockId)) ? [...keys] : null;
}

function joinArrivals(run: RunDetail, reader: Reader, rows: ReadonlyMap<string, BlockRow>) {
  const byBlock = new Map<string, readonly string[] | null>();
  const arrivals = new Map<string, readonly string[]>();
  for (const row of rows.values()) {
    if (row.kind !== "join") continue;
    if (!byBlock.has(row.blockId))
      byBlock.set(row.blockId, arrivalsInto(run, reader, rows, row.blockId));
    const keys = byBlock.get(row.blockId);
    if (keys) arrivals.set(row.key, keys);
  }
  return arrivals;
}

function layout(
  scope: readonly BlockRow[],
  causes: Causes,
  causeOf: ReadonlyMap<string, string>,
  arrivals: Causes,
) {
  const members = new Map(scope.map((row) => [row.key, row]));
  const grouped = new Set<string>();
  const items: ProgressRow[] = [];
  const followers = (key: string) =>
    (causes.get(key) ?? [])
      .flatMap((follower) => {
        const row = members.get(follower);
        return row && !grouped.has(follower) ? [row] : [];
      })
      .sort(byTime);
  const branch = (first: BlockRow) => {
    const rows: BlockRow[] = [];
    const inBranch = new Set<string>();
    const pending = [first];
    const drain = () => {
      for (let row = pending.pop(); row; row = pending.pop()) {
        if (grouped.has(row.key)) continue;
        grouped.add(row.key);
        inBranch.add(row.key);
        rows.push(row);
        pending.push(...followers(row.key));
      }
    };
    drain();
    for (let joined = true; joined;) {
      joined = false;
      for (const [key, sources] of arrivals) {
        const join = members.get(key);
        if (!join || grouped.has(key) || !sources.every((source) => inBranch.has(source))) continue;
        pending.push(join);
        drain();
        joined = true;
      }
    }
    return rows;
  };
  const walked = new Set<string>();
  const walk = (start: string) => {
    const pending = [start];
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      if (walked.has(key)) continue;
      walked.add(key);
      const next = followers(key);
      if (next.length < 2) {
        pending.push(...next.map((row) => row.key));
        continue;
      }
      const branches = next.map(branch);
      items.push({
        kind: "parallel",
        key: `parallel:${key}`,
        at: next[0]!.at,
        branches: branches.map((rows) => layout(rows, causes, causeOf, arrivals)),
      });
    }
  };
  for (const row of [...scope].sort(byTime)) {
    const cause = causeOf.get(row.key);
    if (cause === undefined || !members.has(cause)) walk(cause ?? row.key);
  }
  items.push(...scope.filter((row) => !grouped.has(row.key)));
  return items.sort(byTime);
}

export function progressTimeline(
  run: RunDetail,
  invocations: readonly SubflowInvocation[] = [],
): readonly ProgressRow[] {
  const reader = new Reader(run);
  const joinsNamedByActivationCauses = reader.joinNodes();
  const nodes = [
    ...joinsNamedByActivationCauses,
    ...reader.agentNodes(),
    ...reader.humanNodes(),
    ...reader.waitNodes(),
    ...reader.continuationNodes(),
    ...reader.conditionNodes(),
    ...reader.subflowNodes(invocations),
  ];
  const rows = numbered(nodes);
  const causes = new Map<string, string[]>();
  const causeOf = new Map<string, string>();
  for (const { row, cause } of nodes) {
    const key =
      cause && "start" in cause
        ? "start"
        : cause && rows.has(cause.key)
          ? cause.key
          : row.kind === "join"
            ? null
            : wiredCause(run, reader, rows, row);
    if (key === null) continue;
    causeOf.set(row.key, key);
    causes.set(key, [...(causes.get(key) ?? []), row.key]);
  }
  return layout(
    withAttention(run, rows, invocations),
    causes,
    causeOf,
    joinArrivals(run, reader, rows),
  );
}

export function subflowRun(run: RunDetail, invocation: SubflowInvocation): RunDetail {
  const flow = run.definitions.subflows!.find((item) => item.id === invocation.flowId)!;
  const blocks = new Map(invocation.blocks.map((block) => [block.templateBlockId!, block]));
  const id = (templateId: string) => blocks.get(templateId)?.blockId ?? templateId;
  const graph = flow.graph;
  return {
    ...run,
    input: invocation.input,
    images: invocation.carriesStartImages ? run.images : [],
    titleGeneration: null,
    gateOpen: run.gateOpen && invocation.state === "active",
    result: invocation.ending,
    blocks: invocation.blocks,
    definitions: {
      ...run.definitions,
      flow: {
        ...flow,
        graph: {
          ...graph,
          blocks: graph.blocks.map((block) => ({ ...block, id: id(block.id) })),
          connections: graph.connections.map((wire) => ({
            ...wire,
            sourceBlockId: id(wire.sourceBlockId),
            targetBlockId:
              wire.targetEndingId === undefined ? id(wire.targetBlockId) : wire.targetBlockId,
          })),
          flowInput: { ...graph.flowInput, targetBlockIds: graph.flowInput.targetBlockIds.map(id) },
        },
      },
    },
  };
}
