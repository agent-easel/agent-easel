import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { PHONE_PAIRING_LIFETIME_MS } from "@agent-easel/contracts";

interface IssuedCode {
  readonly hash: Buffer;
  readonly expiresAt: number;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest();

export function phonePairingCodes(currentTimeMillis: () => number) {
  let current: IssuedCode | null = null;
  return {
    issue(): { token: string; expiresAt: number } {
      const token = randomBytes(32).toString("base64url");
      const expiresAt = currentTimeMillis() + PHONE_PAIRING_LIFETIME_MS;
      current = { hash: hashToken(token), expiresAt };
      return { token, expiresAt };
    },
    consume(token: string): { restore(): void } | undefined {
      const issued = current;
      if (!issued || issued.expiresAt <= currentTimeMillis()) return undefined;
      if (!timingSafeEqual(issued.hash, hashToken(token))) return undefined;
      current = null;
      return {
        restore() {
          current ??= issued;
        },
      };
    },
  };
}

export type PhonePairingCodes = ReturnType<typeof phonePairingCodes>;
