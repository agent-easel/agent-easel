import { runOperations, type RunNavigationEntry } from "@agent-easel/contracts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { callPaired } from "../access/paired-client.ts";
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

let snapshot: RunNavigationSnapshot = empty;
let inflight: Promise<void> | undefined;
let lastAttemptAt = 0;
const listeners = new Set<() => void>();

const publish = (next: RunNavigationSnapshot) => {
  snapshot = next;
  for (const listener of listeners) listener();
};

const messageFor = (cause: unknown) =>
  cause instanceof AccessFailure && cause.kind === "unreachable"
    ? "Server unreachable."
    : cause instanceof Error
      ? cause.message
      : "The server did not answer.";

async function fetchRows() {
  publish({ ...snapshot, refreshing: true });
  try {
    const rows = await callPaired(nativeServerAccess, runOperations.listRunNavigation);
    publish({ rows, error: null, fetchedAt: new Date().toISOString(), refreshing: false });
  } catch (cause) {
    publish({ ...snapshot, error: messageFor(cause), refreshing: false });
  }
}

export function refreshRunNavigation(force = false): Promise<void> {
  if (inflight) return inflight;
  if (!force && Date.now() - lastAttemptAt < RUN_REFRESH_MS) return Promise.resolve();
  lastAttemptAt = Date.now();
  inflight = fetchRows().finally(() => {
    inflight = undefined;
  });
  return inflight;
}

export function subscribeRunNavigation(listener: () => void) {
  listeners.add(listener);
  void refreshRunNavigation(snapshot.rows.length === 0);
  return () => listeners.delete(listener);
}

export function runNavigationSnapshot() {
  return snapshot;
}
