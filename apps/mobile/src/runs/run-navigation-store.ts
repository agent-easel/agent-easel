import type { RunNavigationEntry } from "@agent-easel/contracts";
import type { PairingScope } from "../access/pairing-scope.ts";
import { AccessFailure } from "../access/server-access.ts";
import { RUN_REFRESH_MS } from "./refresh.ts";

export interface RunNavigationSnapshot {
  readonly rows: readonly RunNavigationEntry[];
  readonly error: string | null;
  readonly fetchedAt: string | null;
  readonly refreshing: boolean;
}

const empty: RunNavigationSnapshot = {
  rows: [],
  error: null,
  fetchedAt: null,
  refreshing: false,
};

const messageFor = (cause: unknown) =>
  cause instanceof AccessFailure && cause.kind === "unreachable"
    ? "Server unreachable."
    : cause instanceof Error
      ? cause.message
      : "The server did not answer.";

export class RunNavigationStore {
  private snapshot_: RunNavigationSnapshot = empty;
  private inflight: Promise<void> | undefined;
  private lastAttemptAt = 0;
  private epoch: number;
  private readonly listeners = new Set<() => void>();
  private readonly load: () => Promise<readonly RunNavigationEntry[]>;
  private readonly scope: PairingScope;

  constructor(options: {
    readonly load: () => Promise<readonly RunNavigationEntry[]>;
    readonly scope: PairingScope;
  }) {
    this.load = options.load;
    this.scope = options.scope;
    this.epoch = options.scope.current;
    options.scope.subscribe(() => this.startOver());
  }

  snapshot = () => this.snapshot_;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    void this.refresh(this.snapshot_.rows.length === 0);
    return () => this.listeners.delete(listener);
  };

  refresh = (force = false): Promise<void> => {
    if (this.inflight) return this.inflight;
    if (!force && Date.now() - this.lastAttemptAt < RUN_REFRESH_MS) return Promise.resolve();
    this.lastAttemptAt = Date.now();
    const started = this.epoch;
    const run = this.fetchRows(started).finally(() => {
      if (this.inflight === run) this.inflight = undefined;
    });
    this.inflight = run;
    return run;
  };

  private publish(next: RunNavigationSnapshot) {
    this.snapshot_ = next;
    for (const listener of this.listeners) listener();
  }

  private startOver() {
    this.epoch = this.scope.current;
    this.inflight = undefined;
    this.lastAttemptAt = 0;
    this.publish(empty);
  }

  private async fetchRows(started: number) {
    this.publish({ ...this.snapshot_, refreshing: true });
    try {
      const rows = await this.load();
      if (started !== this.epoch) return;
      this.publish({ rows, error: null, fetchedAt: new Date().toISOString(), refreshing: false });
    } catch (cause) {
      if (started !== this.epoch) return;
      this.publish({ ...this.snapshot_, error: messageFor(cause), refreshing: false });
    }
  }
}
