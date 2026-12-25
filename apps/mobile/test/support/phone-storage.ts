import type { StoredConnection } from "../../src/access/server-access.ts";
import type { LocalStore } from "../../src/access/local-store.ts";

export class PhoneStorage implements LocalStore {
  readonly values = new Map<string, string>();
  readonly written: string[] = [];

  read(key: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(key));
  }

  write(key: string, value: string): Promise<void> {
    this.values.set(key, value);
    this.written.push(value);
    return Promise.resolve();
  }
}

class PhonePairing {
  private fingerprint: string | null;
  private record: string;

  constructor(fingerprint: string | null, record: string) {
    this.fingerprint = fingerprint;
    this.record = record;
  }

  pairWith(fingerprint: string | null, record = "{}"): void {
    this.fingerprint = fingerprint;
    this.record = record;
  }

  stored(): Promise<StoredConnection | undefined> {
    const fingerprint = this.fingerprint;
    if (fingerprint === null) return Promise.resolve(undefined);
    return Promise.resolve({
      origins: [`https://${fingerprint.toLowerCase()}.example:8443`],
      fingerprint,
      record: this.record,
    });
  }
}

export const pairedWith = (fingerprint: string | null, record = "{}") =>
  new PhonePairing(fingerprint, record);
