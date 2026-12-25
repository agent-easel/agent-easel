import { nativeLocalStore, nativeOfflineStore } from "./native-local-store.ts";
import { nativeServerAccess } from "./native-server-access.ts";
import { OfflineCache } from "./offline-cache.ts";
import { pairingScope } from "./pairing-scope.ts";
import { ServerReachability } from "./reachability.ts";

const EARLIER_CACHE_KEY = "offline.cache";

async function eraseEarlierCache() {
  if (await nativeLocalStore.read(EARLIER_CACHE_KEY))
    await nativeLocalStore.write(EARLIER_CACHE_KEY, "");
}

void eraseEarlierCache().catch(() => undefined);

export const offlineCache = new OfflineCache({
  local: nativeOfflineStore,
  pairing: nativeServerAccess,
  scope: pairingScope,
});

export const serverReachability = new ServerReachability(pairingScope);
