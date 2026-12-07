import { pairingScope } from "../access/pairing-scope.ts";
import { serverReachability } from "../access/native-offline.ts";
import { libraryStore } from "../library/native-library.ts";
import { refreshRunNavigation } from "../runs/run-navigation.ts";

export function refreshEverything(...alsoRefresh: readonly Promise<unknown>[]) {
  return Promise.allSettled([refreshRunNavigation(true), libraryStore.refresh(), ...alsoRefresh]);
}

export function watchRecovery(): () => void {
  let lostIn: number | undefined;
  return serverReachability.subscribe(() => {
    if (serverReachability.state === "unreachable") {
      lostIn = pairingScope.current;
      return;
    }
    const lost = lostIn;
    lostIn = undefined;
    if (lost === pairingScope.current) void refreshEverything();
  });
}
