import type { StoredConnection } from "./server-access.ts";

export interface PairedServer {
  readonly name: string;
  readonly address: string;
}

export interface PairingRecord {
  readonly server: PairedServer;
  readonly label: string;
  readonly status: "pending" | "approved";
  readonly clientId?: string;
  readonly pairedAt?: string;
}

export function parsePairingRecord(text: string): PairingRecord | undefined {
  try {
    const record = JSON.parse(text) as Partial<PairingRecord> | null;
    return typeof record?.label === "string" &&
      typeof record.server?.name === "string" &&
      typeof record.server.address === "string" &&
      (record.status === "pending" || record.status === "approved")
      ? (record as PairingRecord)
      : undefined;
  } catch {
    return undefined;
  }
}

export const pairingIdentity = (stored: StoredConnection) =>
  `${stored.fingerprint}|${stored.record}`;

export function preferOrigin(origins: readonly string[], origin: string): readonly string[] {
  if (origins[0] === origin || !origins.includes(origin)) return origins;
  return [origin, ...origins.filter((candidate) => candidate !== origin)];
}

export function storedOrigins(
  stored: StoredConnection,
  record = parsePairingRecord(stored.record),
): readonly string[] {
  return record ? preferOrigin(stored.origins, `https://${record.server.address}`) : stored.origins;
}
