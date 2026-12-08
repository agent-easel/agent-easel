import type { RunNavigationEntry } from "@agent-easel/contracts";
import type { CacheSlot } from "../access/offline-cache.ts";
import { PairedResource } from "../access/paired-resource.ts";
import type { PairingScope } from "../access/pairing-scope.ts";
import { RUN_REFRESH_MS } from "./refresh.ts";

export interface RunNavigationSnapshot {
  readonly rows: readonly RunNavigationEntry[];
  readonly error: string | null;
  readonly fetchedAt: string | null;
  readonly refreshing: boolean;
}

const NO_ROWS: readonly RunNavigationEntry[] = [];

export class RunNavigationStore {
  private readonly resource: PairedResource<readonly RunNavigationEntry[]>;
  private seen: unknown;
  private state: RunNavigationSnapshot = {
    rows: NO_ROWS,
    error: null,
    fetchedAt: null,
    refreshing: false,
  };

  constructor(options: {
    readonly load: () => Promise<readonly RunNavigationEntry[]>;
    readonly scope: PairingScope;
    readonly cache?: CacheSlot<readonly RunNavigationEntry[]>;
  }) {
    this.resource = new PairedResource({
      load: () => options.load(),
      scope: options.scope,
      ...(options.cache ? { cache: options.cache } : {}),
      minIntervalMs: RUN_REFRESH_MS,
      fallbackError: "The server did not answer.",
    });
  }

  snapshot = (): RunNavigationSnapshot => {
    const current = this.resource.snapshot();
    if (current !== this.seen) {
      this.seen = current;
      const { data, ...rest } = current;
      this.state = { rows: data ?? NO_ROWS, ...rest };
    }
    return this.state;
  };

  subscribe = (listener: () => void) => {
    const unsubscribe = this.resource.subscribe(listener);
    void this.refresh(this.snapshot().rows.length === 0);
    return unsubscribe;
  };

  refresh = (force = false): Promise<void> => this.resource.refresh(force);
}
