import { useEffect } from "react";
import { useNavigation, useRoute, type StackNavigationProp } from "nitro-ui-navigation";
import type { PairingState } from "../access/pairing-session.ts";

export type Routes = {
  Connect: undefined;
  Scan: undefined;
  EnterAddress: undefined;
  Pairing: undefined;
};

type RouteName = keyof Routes;

export function routeFor(state: PairingState): RouteName | undefined {
  switch (state.step) {
    case "paired":
    case "idle":
      return undefined;
    case "checking":
    case "confirm":
    case "failed":
    case "waiting":
      return "Pairing";
  }
}

export function useFollowPairing(state: PairingState) {
  const navigation = useNavigation<StackNavigationProp<Routes>>();
  const here = useRoute().name as RouteName;
  useEffect(() => {
    if (!navigation.isFocused()) return;
    const target = routeFor(state);
    if (target === "Pairing" && here !== "Pairing") navigation.navigate("Pairing");
    if (state.step === "idle" && here === "Pairing") navigation.popTo("Connect");
  }, [navigation, here, state]);
}
