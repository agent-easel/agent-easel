import { PairingScope } from "../../src/access/pairing-scope.ts";
import { PairingSession, type PairingState } from "../../src/access/pairing-session.ts";
import type { Host } from "./host.ts";

export const TOKEN = "q7Lr0d3HcW2b8tZgK5pXvN1mYsE4aJ6uF9iO0eR3TyU";
export const SECOND_TOKEN = "Z8mKq2VnR4tYpL6wB1dXc9HsJ3aUeG7fN5oIzT0yMvE";
export const PINNED = "72BD".repeat(16).match(/../g)!.join(":");
export const OTHER = "11AA".repeat(16).match(/../g)!.join(":");
export const LAN = "https://192.168.1.20:4312";
export const TAILNET = "https://studio-mac.local:4312";

export const link = (addresses: readonly string[], token = TOKEN) =>
  `agenteasel://pair?${addresses.map((address) => `address=${encodeURIComponent(address)}`).join("&")}&fingerprint=${PINNED.replaceAll(":", "")}&token=${token}`;

export const settled = () => new Promise((resolve) => setImmediate(resolve));

export async function until(pairing: PairingSession, step: PairingState["step"]) {
  for (let attempt = 0; attempt < 50 && pairing.state.step !== step; attempt++) await settled();
  return pairing.state;
}

export interface PairedSession {
  readonly pairing: PairingSession;
  readonly scope: PairingScope;
  recheckOnce(): Promise<void>;
}

function session(host: Host): PairedSession {
  const ticks: (() => void)[] = [];
  const scope = new PairingScope();
  const pairing = new PairingSession(host, {
    scope,
    wait: (_ms, signal) =>
      new Promise<void>((resolve) => {
        ticks.push(resolve);
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  return {
    pairing,
    scope,
    async recheckOnce() {
      await settled();
      ticks.shift()?.();
      await settled();
    },
  };
}

export async function pairApproved(
  host: Host,
  addresses: readonly string[] = [LAN],
  token = TOKEN,
  existing?: PairedSession,
): Promise<PairedSession> {
  host.issueCode(token);
  const paired = existing ?? session(host);
  paired.pairing.submit(link(addresses, token));
  await until(paired.pairing, "waiting");
  host.decide("approved");
  await paired.recheckOnce();
  await until(paired.pairing, "paired");
  return paired;
}
