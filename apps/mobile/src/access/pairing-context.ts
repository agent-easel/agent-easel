import { createContext, useContext, useSyncExternalStore } from "react";
import type { PairingSession, PairingState } from "./pairing-session.ts";

export const PairingContext = createContext<PairingSession | null>(null);

export function usePairing(): { session: PairingSession; state: PairingState } {
  const session: PairingSession | null = useContext(PairingContext);
  if (!session) throw new Error("usePairing needs a PairingContext provider.");
  const state = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.state,
  );
  return { session, state };
}
