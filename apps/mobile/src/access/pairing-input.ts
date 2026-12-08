import type { PhonePairingPayload } from "@agent-easel/contracts";
import {
  parsePhonePairingLink,
  parseServerAddress,
  type ServerAddress,
} from "@agent-easel/domain-validation";

export type PairingInput =
  | { readonly kind: "payload"; readonly payload: PhonePairingPayload }
  | ({ readonly kind: "address" } & ServerAddress)
  | { readonly kind: "invalid"; readonly message: string };

const PAIRING_SCHEME = "agenteasel:";

export function readPairingInput(text: string): PairingInput {
  const trimmed = text.trim();
  if (trimmed.toLowerCase().startsWith(PAIRING_SCHEME)) {
    const payload = parsePhonePairingLink(trimmed);
    return payload
      ? { kind: "payload", payload }
      : {
          kind: "invalid",
          message:
            "This pairing link is not valid. Choose New code on the AgentEasel host and try again.",
        };
  }
  const address = parseServerAddress(trimmed);
  return address
    ? { kind: "address", ...address }
    : {
        kind: "invalid",
        message:
          "Enter the server's https:// address, for example https://factory.tail.example:4312, or paste the pairing link.",
      };
}
