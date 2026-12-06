import type { StoredConnection } from "../../src/access/server-access.ts";
import type { LocalStore } from "../../src/access/local-store.ts";

export class PhoneStorage implements LocalStore {
  readonly values = new Map<string, string>();

  read(key: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(key));
  }

  write(key: string, value: string): Promise<void> {
    this.values.set(key, value);
    return Promise.resolve();
  }
}

class PhonePairing {
  private fingerprint: string | null;

  constructor(fingerprint: string | null) {
    this.fingerprint = fingerprint;
  }

  pairWith(fingerprint: string | null): void {
    this.fingerprint = fingerprint;
  }

  stored(): Promise<StoredConnection | undefined> {
    const fingerprint = this.fingerprint;
    if (fingerprint === null) return Promise.resolve(undefined);
    return Promise.resolve({
      origins: [`https://${fingerprint.toLowerCase()}.example:8443`],
      fingerprint,
      record: "{}",
    });
  }
}

export const pairedWith = (fingerprint: string | null) => new PhonePairing(fingerprint);
