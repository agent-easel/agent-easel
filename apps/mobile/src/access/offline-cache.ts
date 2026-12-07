import type { LocalStore } from "./local-store.ts";
import type { PairingScope } from "./pairing-scope.ts";
import type { ServerAccess } from "./server-access.ts";

export interface CachedEntry<T> {
  readonly data: T;
  readonly fetchedAt: string;
}

export interface CacheSlot<T> {
  read(): Promise<CachedEntry<T> | undefined>;
  write(data: T, fetchedAt: string): Promise<void>;
}

interface Stored {
  readonly pairing: string;
  readonly entries: Readonly<Record<string, CachedEntry<unknown>>>;
}

const STORE_KEY = "offline.cache";
const DETAIL_PREFIX = "detail:";
const DETAIL_LIMIT = 8;
const REWRITE_AFTER_MS = 60_000;

export interface OfflineCacheDeps {
  readonly local: LocalStore;
  readonly pairing: Pick<ServerAccess, "stored">;
  readonly scope: PairingScope;
}

function parse(text: string | undefined): Stored | null {
  if (text === undefined || text === "") return null;
  try {
    const value = JSON.parse(text) as Partial<Stored> | null;
    return typeof value?.pairing === "string" &&
      typeof value.entries === "object" &&
      value.entries !== null
      ? (value as Stored)
      : null;
  } catch {
    return null;
  }
}

function newestDetails(entries: Readonly<Record<string, CachedEntry<unknown>>>) {
  return Object.entries(entries)
    .filter(([key]) => key.startsWith(DETAIL_PREFIX))
    .sort(([, a], [, b]) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt))
    .slice(0, DETAIL_LIMIT)
    .map(([key]) => key);
}

function trimmed(entries: Record<string, CachedEntry<unknown>>) {
  const keep = new Set(newestDetails(entries));
  return Object.fromEntries(
    Object.entries(entries).filter(([key]) => !key.startsWith(DETAIL_PREFIX) || keep.has(key)),
  );
}

export class OfflineCache {
  private readonly local: LocalStore;
  private readonly pairing: Pick<ServerAccess, "stored">;
  private readonly scope: PairingScope;
  private held: Stored | null | undefined;
  private pending: Promise<unknown> = Promise.resolve();

  constructor(deps: OfflineCacheDeps) {
    this.local = deps.local;
    this.pairing = deps.pairing;
    this.scope = deps.scope;
    deps.scope.subscribe(() => {
      this.held = undefined;
      void this.enqueue(() => this.eraseUnlessCurrent());
    });
  }

  read<T>(key: string): Promise<CachedEntry<T> | undefined> {
    const epoch = this.scope.current;
    return this.enqueue(async () => {
      const identity = await this.identity();
      const stored = await this.load();
      if (epoch !== this.scope.current || identity === undefined || stored?.pairing !== identity)
        return undefined;
      return stored.entries[key] as CachedEntry<T> | undefined;
    });
  }

  write(key: string, data: unknown, fetchedAt: string): Promise<void> {
    const epoch = this.scope.current;
    return this.enqueue(async () => {
      const identity = await this.identity();
      if (epoch !== this.scope.current || identity === undefined) return;
      const loaded = await this.load();
      const stored: Stored =
        loaded?.pairing === identity ? loaded : { pairing: identity, entries: {} };
      const known = stored.entries[key];
      if (
        known !== undefined &&
        JSON.stringify(known.data) === JSON.stringify(data) &&
        Date.parse(fetchedAt) - Date.parse(known.fetchedAt) < REWRITE_AFTER_MS
      )
        return;
      const next: Stored = {
        pairing: identity,
        entries: trimmed({ ...stored.entries, [key]: { data, fetchedAt } }),
      };
      this.held = next;
      await this.local.write(STORE_KEY, JSON.stringify(next));
    });
  }

  slot<T>(key: string): CacheSlot<T> {
    return {
      read: () => this.read<T>(key),
      write: (data, fetchedAt) => this.write(key, data, fetchedAt),
    };
  }

  private async identity(): Promise<string | undefined> {
    const stored = await this.pairing.stored();
    return stored === undefined ? undefined : `${stored.fingerprint}|${stored.record}`;
  }

  private async load(): Promise<Stored | null> {
    if (this.held === undefined) this.held = parse(await this.local.read(STORE_KEY));
    return this.held;
  }

  private async eraseUnlessCurrent(): Promise<void> {
    const identity = await this.identity();
    const stored = await this.load();
    if (stored === null || stored.pairing === identity) return;
    this.held = null;
    await this.local.write(STORE_KEY, "");
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.pending.then(task, task);
    this.pending = next.catch(() => undefined);
    return next;
  }
}
