import type { LocalStore } from "./local-store.ts";
import { pairingIdentity } from "./pairing-record.ts";
import type { PairingScope } from "./pairing-scope.ts";
import type { ServerAccess } from "./server-access.ts";

interface CachedEntry<T> {
  readonly data: T;
  readonly fetchedAt: string;
}

export interface CacheSlot<T> {
  read(): Promise<CachedEntry<T> | undefined>;
  write(data: T, fetchedAt: string): Promise<void>;
}

type FetchTimes = Readonly<Record<string, string>>;

interface CacheIndex {
  readonly pairing: string;
  readonly fetched: FetchTimes;
}

interface HeldEntry {
  readonly data: unknown;
  readonly text: string;
}

const INDEX_KEY = "offline.index";
const DETAIL_PREFIX = "detail:";
const DETAIL_LIMIT = 8;
const REWRITE_AFTER_MS = 60_000;

const entryKey = (key: string) => `offline.entry:${key}`;

interface OfflineCacheDeps {
  readonly local: LocalStore;
  readonly pairing: Pick<ServerAccess, "stored">;
  readonly scope: PairingScope;
}

function parsed(text: string | undefined): unknown {
  if (text === undefined || text === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function parseIndex(text: string | undefined): CacheIndex | null {
  const value = parsed(text) as Partial<CacheIndex> | null | undefined;
  return typeof value?.pairing === "string" &&
    typeof value.fetched === "object" &&
    value.fetched !== null
    ? (value as CacheIndex)
    : null;
}

const expiredDetails = (fetched: FetchTimes) =>
  Object.entries(fetched)
    .filter(([key]) => key.startsWith(DETAIL_PREFIX))
    .sort(([, a], [, b]) => Date.parse(b) - Date.parse(a))
    .slice(DETAIL_LIMIT)
    .map(([key]) => key);

export class OfflineCache {
  private readonly local: LocalStore;
  private readonly pairing: Pick<ServerAccess, "stored">;
  private readonly scope: PairingScope;
  private index: CacheIndex | null | undefined;
  private readonly held = new Map<string, HeldEntry>();
  private pending: Promise<unknown> = Promise.resolve();

  constructor(deps: OfflineCacheDeps) {
    this.local = deps.local;
    this.pairing = deps.pairing;
    this.scope = deps.scope;
    deps.scope.subscribe(() => {
      this.index = undefined;
      this.held.clear();
      void this.enqueue(() => this.eraseUnlessCurrent());
    });
  }

  read<T>(key: string): Promise<CachedEntry<T> | undefined> {
    const epoch = this.scope.current;
    return this.enqueue(async () => {
      const identity = await this.identity();
      const index = await this.loadIndex();
      const fetchedAt = index?.fetched[key];
      if (identity === undefined || index?.pairing !== identity || fetchedAt === undefined)
        return undefined;
      const text = await this.local.read(entryKey(key));
      const data = parsed(text);
      if (epoch !== this.scope.current || text === undefined || data === undefined)
        return undefined;
      this.held.set(key, { data, text });
      return { data: data as T, fetchedAt };
    });
  }

  write(key: string, data: unknown, fetchedAt: string): Promise<void> {
    const epoch = this.scope.current;
    return this.enqueue(async () => {
      const identity = await this.identity();
      if (epoch !== this.scope.current || identity === undefined) return;
      const fetched = await this.fetchedUnder(identity);
      const known = this.held.get(key);
      const text = known && known.data === data ? known.text : JSON.stringify(data);
      const unchanged = known?.text === text;
      const age = Date.parse(fetchedAt) - Date.parse(fetched[key] ?? "");
      if (unchanged && age < REWRITE_AFTER_MS) return;
      if (!unchanged) await this.local.write(entryKey(key), text);
      this.held.set(key, { data, text });
      await this.saveIndex(identity, { ...fetched, [key]: fetchedAt });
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
    return stored === undefined ? undefined : pairingIdentity(stored);
  }

  private async loadIndex(): Promise<CacheIndex | null> {
    if (this.index === undefined) this.index = parseIndex(await this.local.read(INDEX_KEY));
    return this.index;
  }

  private async fetchedUnder(identity: string): Promise<FetchTimes> {
    const index = await this.loadIndex();
    if (index?.pairing === identity) return index.fetched;
    if (index) await this.erase(index);
    return {};
  }

  private async saveIndex(pairing: string, fetched: FetchTimes) {
    const expired = new Set(expiredDetails(fetched));
    this.index = {
      pairing,
      fetched: Object.fromEntries(Object.entries(fetched).filter(([key]) => !expired.has(key))),
    };
    await this.local.write(INDEX_KEY, JSON.stringify(this.index));
    await this.eraseEntries([...expired]);
  }

  private async eraseUnlessCurrent(): Promise<void> {
    const identity = await this.identity();
    const index = await this.loadIndex();
    if (index !== null && index.pairing !== identity) await this.erase(index);
  }

  private async erase(index: CacheIndex): Promise<void> {
    this.index = null;
    await this.eraseEntries(Object.keys(index.fetched));
    await this.local.write(INDEX_KEY, "");
  }

  private async eraseEntries(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      this.held.delete(key);
      await this.local.write(entryKey(key), "");
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.pending.then(task, task);
    this.pending = next.catch(() => undefined);
    return next;
  }
}
