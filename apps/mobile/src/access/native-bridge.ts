import type { ClientPlatform } from "@agent-easel/contracts";
import { decodeBase64, encodeBase64 } from "./base64.ts";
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

export interface DeviceBridge {
  send(request: BridgeRequest): Promise<PinnedResponse>;
  sendBinary(request: BridgeRequest, body: string): Promise<PinnedResponse>;
}

export interface BridgeHost extends DeviceBridge {
  readonly deviceLabel: string;
  readonly platform: ClientPlatform;
  presentedFingerprint(origin: string): Promise<string>;
  stored(): Promise<StoredConnection | undefined>;
  updateRecord(record: string): Promise<boolean>;
  forget(): Promise<void>;
}

const carried = (bytes: Uint8Array | undefined) => encodeBase64(bytes ?? new Uint8Array());

const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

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
    body: textOf(decodeBase64(reply.body)),
  }));
}

export function bridgeSendBytes(
  bridge: DeviceBridge,
  request: PinnedRequest,
): Promise<PinnedBytesResponse> {
  return bridge
    .sendBinary(bridgeRequest(request), carried(request.bodyBytes))
    .then((reply) => ({ status: reply.status, body: decodeBase64(reply.body) }));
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
