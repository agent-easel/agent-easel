import { runOperations } from "@agent-easel/contracts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import { offlineCache } from "../access/native-offline.ts";
import { pairingScope } from "../access/pairing-scope.ts";
import { RunNavigationStore } from "./run-navigation-store.ts";

export type { RunNavigationSnapshot } from "./run-navigation-store.ts";

const store = new RunNavigationStore({
  scope: pairingScope,
  cache: offlineCache.slot("runs"),
  load: () => callPaired(nativeServerAccess, runOperations.listRunNavigation),
});

export const refreshRunNavigation = store.refresh;
export const subscribeRunNavigation = store.subscribe;
export const runNavigationSnapshot = store.snapshot;
