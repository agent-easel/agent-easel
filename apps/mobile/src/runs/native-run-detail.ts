import { offlineCache } from "../access/native-offline.ts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import { pairingScope } from "../access/pairing-scope.ts";
import {
  PagedRunDetailReader,
  RunDetailStore,
  type PairedCall,
  type SerializedRunDetail,
} from "./run-detail.ts";

const call: PairedCall = (definition, values) =>
  callPaired(nativeServerAccess, definition, { values });

const reader = new PagedRunDetailReader(call, pairingScope);
const stores = new Map<string, RunDetailStore>();

function runDetailStoreFor(runId: string): RunDetailStore {
  const existing = stores.get(runId);
  if (existing) return existing;
  const created = new RunDetailStore({
    runId,
    reader,
    scope: pairingScope,
    cache: offlineCache.slot<SerializedRunDetail>(`detail:${runId}`),
  });
  stores.set(runId, created);
  return created;
}

export function refreshRunDetail(runId: string) {
  return runDetailStoreFor(runId).refresh(true);
}

export function pollRunDetail(runId: string) {
  return runDetailStoreFor(runId).poll();
}

export function subscribeRunDetail(runId: string, listener: () => void) {
  return runDetailStoreFor(runId).subscribe(listener);
}

export function runDetailSnapshot(runId: string) {
  return runDetailStoreFor(runId).getSnapshot();
}

export function openRunDetailScope(runId: string, key: string, scope: readonly string[]) {
  runDetailStoreFor(runId).open(key, scope);
}

export function closeRunDetailScope(runId: string, key: string) {
  runDetailStoreFor(runId).close(key);
}
