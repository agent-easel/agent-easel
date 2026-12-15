import { nativeLocalStore } from "./native-local-store.ts";
import { nativeServerAccess } from "./native-server-access.ts";
import { OfflineCache } from "./offline-cache.ts";
import { pairingScope } from "./pairing-scope.ts";
import { ServerReachability } from "./reachability.ts";

export const offlineCache = new OfflineCache({
  local: nativeLocalStore,
  pairing: nativeServerAccess,
  scope: pairingScope,
});

export const serverReachability = new ServerReachability(pairingScope);
