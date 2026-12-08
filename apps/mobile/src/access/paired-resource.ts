import type { CacheSlot } from "./offline-cache.ts";
import type { PairingScope } from "./pairing-scope.ts";
import { isUnreachable } from "./server-access.ts";

interface ResourceState<Data> {
  readonly data: Data | null;
  readonly error: string | null;
  readonly fetchedAt: string | null;
  readonly refreshing: boolean;
}

export interface ResourceCodec<Data, Stored> {
  readonly pack: (data: Data) => Stored;
  readonly unpack: (stored: Stored) => Data;
}

export interface PairedResourceOptions<Data, Stored> {
  readonly load: (current: () => void) => Promise<Data>;
  readonly scope: PairingScope;
  readonly cache?: CacheSlot<Stored>;
  readonly codec?: ResourceCodec<Data, Stored>;
  readonly minIntervalMs?: number;
  readonly fallbackError: string;
}

const messageOf = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback;

export class PairedResource<Data, Stored = Data> {
  private state_: ResourceState<Data> = {
    data: null,
    error: null,
    fetchedAt: null,
    refreshing: false,
  };
  private inflight: Promise<void> | undefined;
  private lastAttemptAt = 0;
  private epoch: number;
  private readonly listeners = new Set<() => void>();
  private readonly options: PairedResourceOptions<Data, Stored>;

  constructor(options: PairedResourceOptions<Data, Stored>) {
    this.options = options;
    this.epoch = options.scope.current;
    options.scope.subscribe(() => this.startOver());
    void this.restore();
  }

  snapshot = () => this.state_;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  refresh = (force = false): Promise<void> => {
    if (this.inflight) return this.inflight;
    const interval = this.options.minIntervalMs ?? 0;
    if (!force && Date.now() - this.lastAttemptAt < interval) return Promise.resolve();
    this.lastAttemptAt = Date.now();
    const run = this.fetch(this.epoch).finally(() => {
      if (this.inflight === run) this.inflight = undefined;
    });
    this.inflight = run;
    return run;
  };

  private publish(next: ResourceState<Data>) {
    this.state_ = next;
    for (const listener of this.listeners) listener();
  }

  private startOver() {
    this.epoch = this.options.scope.current;
    this.inflight = undefined;
    this.lastAttemptAt = 0;
    this.publish({ data: null, error: null, fetchedAt: null, refreshing: false });
    void this.restore();
  }

  private async restore() {
    const started = this.epoch;
    const cached = await this.options.cache?.read().catch(() => undefined);
    if (!cached || started !== this.epoch || this.state_.fetchedAt !== null) return;
    const data = this.options.codec
      ? this.options.codec.unpack(cached.data)
      : (cached.data as unknown as Data);
    this.publish({ ...this.state_, data, fetchedAt: cached.fetchedAt });
  }

  private async fetch(started: number) {
    this.publish({ ...this.state_, refreshing: true });
    try {
      const data = await this.options.load(this.options.scope.bind());
      if (started !== this.epoch) return;
      const fetchedAt = new Date().toISOString();
      this.publish({ data, error: null, fetchedAt, refreshing: false });
      const stored = this.options.codec
        ? this.options.codec.pack(data)
        : (data as unknown as Stored);
      void this.options.cache?.write(stored, fetchedAt).catch(() => undefined);
    } catch (cause) {
      if (started !== this.epoch) return;
      this.publish({
        ...this.state_,
        error: isUnreachable(cause) ? null : messageOf(cause, this.options.fallbackError),
        refreshing: false,
      });
    }
  }
}
