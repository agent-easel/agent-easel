import type { PairingSession, PairingState } from "../../src/access/pairing-session.ts";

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
