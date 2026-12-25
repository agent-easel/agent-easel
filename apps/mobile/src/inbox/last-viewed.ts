import type { LocalStore } from "../access/local-store.ts";
import type { ServerAccess } from "../access/server-access.ts";
import { NEW_RESULTS_WINDOW_MS } from "../runs/inbox-groups.ts";

export interface LastViewedSnapshot {
  readonly at: ReadonlyMap<string, string>;
}

type ViewedScopes = Readonly<Record<string, Readonly<Record<string, string>>>>;

const STORE_KEY = "inbox.last-viewed";

export interface LastViewedDeps {
  readonly local: LocalStore;
  readonly pairing: Pick<ServerAccess, "stored">;
  readonly now?: () => number;
}

function parseScopes(text: string | undefined): ViewedScopes {
  if (text === undefined) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null) return {};
    const scopes: Record<string, Record<string, string>> = {};
    for (const [scope, viewed] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof viewed !== "object" || viewed === null) continue;
      scopes[scope] = Object.fromEntries(
        Object.entries(viewed).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      );
    }
    return scopes;
  } catch {
    return {};
  }
}

function withoutExpiredViews(scopes: ViewedScopes, nowMs: number): ViewedScopes {
  const horizon = nowMs - NEW_RESULTS_WINDOW_MS;
  const kept: Record<string, Record<string, string>> = {};
  for (const [scope, viewed] of Object.entries(scopes)) {
    const recent = Object.entries(viewed).filter(([, at]) => Date.parse(at) >= horizon);
    if (recent.length > 0) kept[scope] = Object.fromEntries(recent);
  }
  return kept;
}

export class LastViewed {
  private readonly local: LocalStore;
  private readonly pairing: Pick<ServerAccess, "stored">;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private scopes: ViewedScopes = {};
  private state: LastViewedSnapshot = { at: new Map() };
  private scope: string | null | undefined;
  private pending: Promise<void> = Promise.resolve();

  constructor(deps: LastViewedDeps) {
    this.local = deps.local;
    this.pairing = deps.pairing;
    this.now = deps.now ?? Date.now;
  }

  get view(): LastViewedSnapshot {
    return this.state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  sync(): Promise<void> {
    return this.enqueue(() => this.hydrate());
  }

  mark(runId: string, at = new Date(this.now()).toISOString()): Promise<void> {
    this.remember(runId, at);
    return this.enqueue(async () => {
      await this.hydrate();
      await this.persist(runId, at);
      this.remember(runId, at);
    });
  }

  private remember(runId: string, at: string): void {
    this.state = { at: new Map(this.state.at).set(runId, at) };
    this.publish();
  }

  private async hydrate(): Promise<void> {
    const scope = (await this.pairing.stored())?.fingerprint ?? null;
    if (scope === this.scope) return;
    this.scope = scope;
    this.scopes = withoutExpiredViews(parseScopes(await this.local.read(STORE_KEY)), this.now());
    this.state = { at: new Map(Object.entries(scope === null ? {} : (this.scopes[scope] ?? {}))) };
    this.publish();
  }

  private async persist(runId: string, at: string): Promise<void> {
    const scope = this.scope;
    if (scope === null || scope === undefined) return;
    const viewed = { ...this.scopes[scope], [runId]: at };
    this.scopes = withoutExpiredViews({ ...this.scopes, [scope]: viewed }, this.now());
    await this.local.write(STORE_KEY, JSON.stringify(this.scopes));
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = () => task();
    const next = this.pending.then(run, run);
    this.pending = next.catch(() => undefined);
    return next;
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}
