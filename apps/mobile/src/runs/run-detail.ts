import {
  runOperations,
  type OperationDefinition,
  type OperationOutput,
  type OperationParameterValues,
  type RunDetail,
  type SubflowInvocation,
  type SubflowInvocationPath,
} from "@agent-easel/contracts";
import { progressTimeline, subflowRun, type ProgressRow } from "@agent-easel/domain-validation";
import type { CacheSlot } from "../access/offline-cache.ts";
import type { PairingScope } from "../access/pairing-scope.ts";
import { isUnreachable } from "../access/server-access.ts";
import { RUN_REFRESH_MS } from "./refresh.ts";

export type PairedCall = <D extends OperationDefinition>(
  definition: D,
  values?: OperationParameterValues<D>,
) => Promise<OperationOutput<D>>;

export interface RunDetailBundle {
  readonly detail: RunDetail;
  readonly invocations: ReadonlyMap<string, SubflowInvocation>;
  readonly evidence: ReadonlyMap<string, SubflowInvocationPath>;
}

export interface RunDetailReader {
  read(runId: string, scope?: readonly string[]): Promise<RunDetailBundle>;
}

export interface RunDetailSnapshot {
  readonly bundle: RunDetailBundle | null;
  readonly error: string | null;
  readonly fetchedAt: string | null;
  readonly refreshing: boolean;
}

export interface SerializedRunDetail {
  readonly detail: RunDetail;
  readonly invocations: readonly (readonly [string, SubflowInvocation])[];
  readonly evidence: readonly (readonly [string, SubflowInvocationPath])[];
}

const serializeBundle = (bundle: RunDetailBundle): SerializedRunDetail => ({
  detail: bundle.detail,
  invocations: [...bundle.invocations],
  evidence: [...bundle.evidence],
});

const reviveBundle = (stored: SerializedRunDetail): RunDetailBundle => ({
  detail: stored.detail,
  invocations: new Map(stored.invocations),
  evidence: new Map(stored.evidence),
});

const emptyQuery = "";
const MAX_PAGES = 20;

export class PagedRunDetailReader implements RunDetailReader {
  private readonly call: PairedCall;
  private readonly pairing: PairingScope;
  private placements = new Map<string, Set<string>>();
  private epoch: number;

  constructor(call: PairedCall, pairing: PairingScope) {
    this.call = call;
    this.pairing = pairing;
    this.epoch = pairing.current;
  }

  async read(runId: string, scope: readonly string[] = []): Promise<RunDetailBundle> {
    const current = this.pairing.bind();
    const call: PairedCall = (definition, values) => {
      current();
      return this.call(definition, values);
    };
    const detail = await call(runOperations.getRun, [runId]);
    const known = this.placementsFor(runId);
    const invocations = new Map<string, SubflowInvocation>();
    const evidence = new Map<string, SubflowInvocationPath>();
    for (const placement of detail.subflows ?? []) known.add(placement.blockId);
    for (const invocationId of scope) {
      await this.trace(call, runId, invocationId, known, invocations, evidence);
    }
    for (const blockId of known) await this.page(call, runId, blockId, invocations);
    current();
    return { detail, invocations, evidence };
  }

  private placementsFor(runId: string) {
    if (this.epoch !== this.pairing.current) {
      this.epoch = this.pairing.current;
      this.placements = new Map();
    }
    const known = this.placements.get(runId);
    if (known) return known;
    const created = new Set<string>();
    this.placements.set(runId, created);
    return created;
  }

  private async trace(
    call: PairedCall,
    runId: string,
    invocationId: string,
    known: Set<string>,
    invocations: Map<string, SubflowInvocation>,
    evidence: Map<string, SubflowInvocationPath>,
  ) {
    if (evidence.has(invocationId)) return;
    const path = await call(runOperations.getSubflowInvocation, [runId, invocationId]);
    evidence.set(invocationId, path);
    for (const ancestor of path.ancestors) invocations.set(ancestor.id, ancestor);
    for (const placement of path.placements) {
      known.add(placement.blockId);
      const defaulted = placement.defaultInvocation;
      if (defaulted) invocations.set(defaulted.id, defaulted);
    }
    invocations.set(path.invocation.id, path.invocation);
  }

  private async page(
    call: PairedCall,
    runId: string,
    blockId: string,
    invocations: Map<string, SubflowInvocation>,
  ) {
    let cursor = emptyQuery;
    for (let visited = 0; visited < MAX_PAGES; visited += 1) {
      const read = await call(runOperations.listSubflowInvocations, [
        runId,
        blockId,
        emptyQuery,
        cursor,
      ]);
      for (const invocation of read.invocations) invocations.set(invocation.id, invocation);
      if (read.nextCursor === null) return;
      cursor = read.nextCursor;
    }
  }
}

const emptyDetailSnapshot = (): RunDetailSnapshot => ({
  bundle: null,
  error: null,
  fetchedAt: null,
  refreshing: false,
});

export interface RunDetailStoreDeps {
  readonly runId: string;
  readonly reader: RunDetailReader;
  readonly scope: PairingScope;
  readonly cache?: CacheSlot<SerializedRunDetail>;
  readonly refreshMs?: number;
  readonly now?: () => number;
}

export class RunDetailStore {
  private readonly runId: string;
  private readonly reader: RunDetailReader;
  private readonly refreshMs: number;
  private readonly now: () => number;
  private readonly scopes = new Map<string, readonly string[]>();
  private readonly listeners = new Set<() => void>();
  private snapshot: RunDetailSnapshot = emptyDetailSnapshot();
  private inflight: Promise<void> | undefined;
  private lastAttemptAt = 0;
  private readonly pairing: PairingScope;
  private readonly cache: CacheSlot<SerializedRunDetail> | undefined;
  private epoch: number;

  constructor(deps: RunDetailStoreDeps) {
    this.runId = deps.runId;
    this.reader = deps.reader;
    this.refreshMs = deps.refreshMs ?? RUN_REFRESH_MS;
    this.now = deps.now ?? Date.now;
    this.pairing = deps.scope;
    this.cache = deps.cache;
    this.epoch = deps.scope.current;
    deps.scope.subscribe(() => this.startOver());
    void this.restore();
  }

  getSnapshot = (): RunDetailSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  open(key: string, scope: readonly string[]) {
    const added = !this.scopes.has(key);
    this.scopes.set(key, scope);
    if (added || this.snapshot.bundle === null) void this.refresh(true);
  }

  poll(): Promise<void> {
    return this.refresh();
  }

  close(key: string) {
    if (!this.scopes.delete(key)) return;
    void this.refresh(true);
  }

  refresh(force = false): Promise<void> {
    if (this.inflight) return this.inflight;
    if (!force && this.now() - this.lastAttemptAt < this.refreshMs) return Promise.resolve();
    this.lastAttemptAt = this.now();
    const started = this.epoch;
    this.publish({ ...this.snapshot, refreshing: true });
    const settled = this.read().then(
      (bundle) => {
        if (started !== this.epoch) return;
        const fetchedAt = new Date(this.now()).toISOString();
        this.publish({ bundle, error: null, fetchedAt, refreshing: false });
        void this.cache?.write(serializeBundle(bundle), fetchedAt).catch(() => undefined);
      },
      (cause: unknown) => {
        if (started !== this.epoch) return;
        this.publish({
          ...this.snapshot,
          error: isUnreachable(cause)
            ? null
            : cause instanceof Error
              ? cause.message
              : "The server did not answer.",
          refreshing: false,
        });
      },
    );
    const inflight = settled.finally(() => {
      if (this.inflight === inflight) this.inflight = undefined;
    });
    this.inflight = inflight;
    return inflight;
  }

  private startOver() {
    this.epoch = this.pairing.current;
    this.inflight = undefined;
    this.lastAttemptAt = 0;
    this.publish(emptyDetailSnapshot());
  }

  private async restore() {
    const started = this.epoch;
    const cached = await this.cache?.read().catch(() => undefined);
    if (!cached || started !== this.epoch || this.snapshot.fetchedAt !== null) return;
    this.publish({
      ...this.snapshot,
      bundle: reviveBundle(cached.data),
      fetchedAt: cached.fetchedAt,
    });
  }

  private scope() {
    const requested = new Set<string>();
    for (const scope of this.scopes.values()) for (const id of scope) requested.add(id);
    return [...requested];
  }

  private read() {
    return this.reader.read(this.runId, this.scope());
  }

  private publish(next: RunDetailSnapshot) {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

export function runScope(bundle: RunDetailBundle, scope: readonly string[]): RunDetail {
  const live = new Map(bundle.detail.blocks.map((block) => [block.blockId, block]));
  const joins = new Map(bundle.detail.joins.map((join) => [join.blockId, join]));
  for (const id of scope) {
    for (const join of bundle.evidence.get(id)?.joins ?? []) {
      if (!joins.has(join.blockId)) joins.set(join.blockId, join);
    }
  }
  let run: RunDetail = { ...bundle.detail, joins: [...joins.values()] };
  for (const id of scope) {
    const invocation = bundle.invocations.get(id);
    if (!invocation) throw new Error("This Subflow is no longer in this Run.");
    run = subflowRun(run, {
      ...invocation,
      blocks: invocation.blocks.map((inner) => live.get(inner.blockId) ?? inner),
    });
  }
  return run;
}

export function progressRows(
  bundle: RunDetailBundle,
  scope: readonly string[],
): readonly ProgressRow[] {
  return progressTimeline(runScope(bundle, scope), [...bundle.invocations.values()]);
}
