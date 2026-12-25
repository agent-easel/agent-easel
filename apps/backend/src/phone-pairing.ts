import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { PHONE_PAIRING_LIFETIME_MS } from "@agent-easel/contracts";

interface IssuedCode {
  readonly hash: Buffer;
  readonly expiresAt: number;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest();

export function phonePairingCodes(currentTimeMillis: () => number) {
  let current: IssuedCode | null = null;
  let generation = 0;
  return {
    issue(): { token: string; expiresInMs: number } {
      const token = randomBytes(32).toString("base64url");
      generation += 1;
      current = {
        hash: hashToken(token),
        expiresAt: currentTimeMillis() + PHONE_PAIRING_LIFETIME_MS,
      };
      return { token, expiresInMs: PHONE_PAIRING_LIFETIME_MS };
    },
    consume(token: string): { restore(): void } | undefined {
      const issued = current;
      if (!issued || issued.expiresAt <= currentTimeMillis()) return undefined;
      if (!timingSafeEqual(issued.hash, hashToken(token))) return undefined;
      const consumedGeneration = generation;
      let restored = false;
      current = null;
      return {
        restore() {
          if (restored || generation !== consumedGeneration) return;
          restored = true;
          current ??= issued;
        },
      };
    },
  };
}

export type PhonePairingCodes = ReturnType<typeof phonePairingCodes>;
