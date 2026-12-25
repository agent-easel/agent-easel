import type { ClientPlatform } from "@agent-easel/contracts";
import type {
  CredentialUse,
  PinnedBytesResponse,
  PinnedRequest,
  PinnedResponse,
  ServerAccess,
  StoredConnection,
} from "./server-access.ts";

export interface BridgeRequest {
  readonly origin: string;
  readonly fingerprint: string;
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly credential: CredentialUse;
  readonly storeOrigins?: string[];
  readonly storeRecord?: string;
}

export interface BridgeBytesResponse {
  readonly status: number;
  readonly body: ArrayBuffer;
}

export interface DeviceBridge {
  send(request: BridgeRequest): Promise<PinnedResponse>;
  sendBinary(request: BridgeRequest, body?: ArrayBuffer): Promise<BridgeBytesResponse>;
}

export interface BridgeHost extends DeviceBridge {
  readonly deviceLabel: string;
  readonly platform: ClientPlatform;
  presentedFingerprint(origin: string): Promise<string>;
  stored(): Promise<StoredConnection | undefined>;
  updateRecord(record: string): Promise<boolean>;
  forget(): Promise<void>;
}

const carried = (bytes: Uint8Array) => {
  const { buffer, byteOffset, byteLength } = bytes;
  const whole = byteOffset === 0 && byteLength === buffer.byteLength;
  return (whole ? buffer : buffer.slice(byteOffset, byteOffset + byteLength)) as ArrayBuffer;
};

export function bridgeRequest(request: PinnedRequest): BridgeRequest {
  return {
    origin: request.origin,
    fingerprint: request.fingerprint,
    method: request.method,
    path: request.path,
    headers: { ...request.headers },
    ...(request.body === undefined ? {} : { body: request.body }),
    credential: request.credential,
    ...(request.store === undefined
      ? {}
      : { storeOrigins: [...request.store.origins], storeRecord: request.store.record }),
  };
}

export function bridgeSend(bridge: DeviceBridge, request: PinnedRequest): Promise<PinnedResponse> {
  const bytes = request.bodyBytes;
  if (bytes === undefined) return bridge.send(bridgeRequest(request));
  return bridge.sendBinary(bridgeRequest(request), carried(bytes)).then((reply) => ({
    status: reply.status,
    body: new TextDecoder().decode(new Uint8Array(reply.body)),
  }));
}

export function bridgeSendBytes(
  bridge: DeviceBridge,
  request: PinnedRequest,
): Promise<PinnedBytesResponse> {
  const bytes = request.bodyBytes;
  return bridge
    .sendBinary(bridgeRequest(request), bytes && carried(bytes))
    .then((reply) => ({ status: reply.status, body: new Uint8Array(reply.body) }));
}

export function bridgeServerAccess(host: BridgeHost): ServerAccess {
  return {
    get deviceLabel() {
      return host.deviceLabel;
    },
    platform: host.platform,
    presentedFingerprint: (origin) => host.presentedFingerprint(origin),
    send: (request) => bridgeSend(host, request),
    sendBytes: (request) => bridgeSendBytes(host, request),
    stored: () => host.stored(),
    updateRecord: (record) => host.updateRecord(record),
    forget: () => host.forget(),
  };
}
