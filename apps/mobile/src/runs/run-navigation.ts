import { runOperations } from "@agent-easel/contracts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import { pairingScope } from "../access/pairing-scope.ts";
import { RunNavigationStore } from "./run-navigation-store.ts";

export { RUN_REFRESH_MS, type RunNavigationSnapshot } from "./run-navigation-store.ts";

const store = new RunNavigationStore({
  scope: pairingScope,
  load: () => callPaired(nativeServerAccess, runOperations.listRunNavigation),
});

export const refreshRunNavigation = store.refresh;
export const subscribeRunNavigation = store.subscribe;
export const runNavigationSnapshot = store.snapshot;
