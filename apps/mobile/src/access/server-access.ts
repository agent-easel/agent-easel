import type { ClientPlatform, OperationMethod } from "@agent-easel/contracts";

export type CredentialUse = "none" | "capture" | "attach";

export interface PinnedRequest {
  readonly origin: string;
  readonly fingerprint: string;
  readonly method: OperationMethod;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly bodyBytes?: Uint8Array;
  readonly credential: CredentialUse;
  readonly store?: { readonly origins: readonly string[]; readonly record: string };
}

export interface PinnedResponse {
  readonly status: number;
  readonly body: string;
  readonly etag?: string;
}

export interface PinnedBytesResponse {
  readonly status: number;
  readonly body: Uint8Array;
}

export interface StoredConnection {
  readonly origins: readonly string[];
  readonly fingerprint: string;
  readonly record: string;
}

export type AccessFailureKind = "untrusted" | "unreachable" | "no-credential";

export class AccessFailure extends Error {
  readonly kind: AccessFailureKind;

  constructor(kind: AccessFailureKind) {
    super(`Server access failed: ${kind}`);
    this.kind = kind;
  }
}

export interface ServerAccess {
  readonly deviceLabel: string;
  readonly platform: ClientPlatform;
  presentedFingerprint(origin: string): Promise<string>;
  send(request: PinnedRequest): Promise<PinnedResponse>;
  sendBytes(request: PinnedRequest): Promise<PinnedBytesResponse>;
  stored(): Promise<StoredConnection | undefined>;
  updateRecord(record: string): Promise<boolean>;
  forget(): Promise<void>;
}

export const isUnreachable = (cause: unknown): cause is AccessFailure =>
  cause instanceof AccessFailure && cause.kind === "unreachable";
