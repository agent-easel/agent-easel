import { useEffect, useState } from "react";
import { clientAccessServerOperations } from "@agent-easel/contracts";
import { useNavigation } from "nitro-ui-navigation";
import { usePairing } from "../access/pairing-context.ts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import type { ConnectionCheck } from "./connection-details.ts";

const CHECK_MS = 5_000;

export function useConnectionCheck(): ConnectionCheck {
  const { session } = usePairing();
  const navigation = useNavigation();
  const [check, setCheck] = useState<ConnectionCheck>({ reachable: null, version: null });
  useEffect(() => {
    let live = true;
    const run = async () => {
      void session.verify().catch(() => undefined);
      try {
        const protocol = await callPaired(
          nativeServerAccess,
          clientAccessServerOperations.getProtocol,
          { credential: "none" },
        );
        if (live) setCheck({ reachable: true, version: protocol.application });
      } catch {
        if (live) setCheck((previous) => ({ reachable: false, version: previous.version }));
      }
    };
    void run();
    const timer = setInterval(() => void run(), CHECK_MS);
    const unsubscribe = navigation.addListener("focus", () => void run());
    return () => {
      live = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, [navigation, session]);
  return check;
}
