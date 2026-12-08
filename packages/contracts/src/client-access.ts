import { operation } from "./operation.ts";

export type ClientKind = "desktop" | "browser" | "phone";
export type ClientPlatform = "ios" | "android";
export type ClientAccessStatus = "pending" | "approved" | "denied" | "revoked";
export interface FactoryClient {
  readonly id: string;
  readonly label: string;
  readonly kind: ClientKind;
  readonly platform?: ClientPlatform | null;
  readonly status: ClientAccessStatus;
  /** Shown on the requesting device and the host so the owner approves the right request. */
  readonly verificationCode: string;
  readonly requestedAt: string;
  readonly decidedAt: string | null;
  readonly lastSeenAt: string | null;
}
export type RequestClientAccessInput =
  | { readonly label: string; readonly kind: "desktop" | "browser" }
  | { readonly label: string; readonly kind: "phone"; readonly platform: ClientPlatform };
/** The secret credential is returned exactly once, to the requesting client. */
export interface ClientAccessGrant {
  readonly client: FactoryClient;
  readonly credential: string;
}
/** `none`: no request is known for this credential (never sent, expired or forgotten). */
export type ClientAccessState =
  | { readonly status: "none" }
  | { readonly status: ClientAccessStatus; readonly client: FactoryClient };
/**
 * `host`: the request reached the host-local loopback surface, which owns the server.
 * `remote`: an approved-client listener; product access follows `access`.
 */
export type ClientScope = (
  | { readonly scope: "host" }
  | { readonly scope: "remote"; readonly access: ClientAccessState }
) & {
  /**
   * This Factory server's identity, for the host and approved clients only, so a client can
   * bind what it caches to the server it came from. Servers before protocol 10 send none.
   */
  readonly serverId?: string;
};

/** Factory client/server wire compatibility, independent of application release numbers. */
export interface ProtocolDescriptor {
  readonly protocol: number;
  /** Oldest peer protocol this side still interoperates with. */
  readonly minimumPeerProtocol: number;
  readonly application: string;
}
export type ProtocolCompatibility =
  | { readonly kind: "compatible" }
  | {
      readonly kind: "update-client" | "update-server";
      readonly message: string;
    };

/** Host lifecycle facts used before Quit, role switch or update installation. */
export interface HostLifecycle {
  /** Active Runs; Quit leaves them to T3 and later reconciliation, it never Stops them. */
  readonly openRunCount: number;
}

/** Remote access settings and certificate identity shown only on the host-local panel. */
export interface RemoteAccessStatus {
  readonly enabled: boolean;
  readonly port: number;
  readonly addresses: readonly string[];
  /** SHA-256 fingerprint of the certificate authority clients pin or install. */
  readonly certificateFingerprint: string | null;
  readonly certificateSource: "factory" | "provided" | null;
  readonly problem: string | null;
}

export const PHONE_PAIRING_LINK = "agenteasel://pair";
export const PHONE_PAIRING_LIFETIME_MS = 5 * 60_000;
export interface PhonePairingPayload {
  readonly addresses: readonly string[];
  readonly fingerprint: string;
  readonly token: string;
}
export interface PhonePairing {
  readonly payload: string;
  readonly address: string;
  readonly expiresAt: string;
}
export interface RedeemPhonePairingInput {
  readonly token: string;
  readonly label: string;
  readonly platform: ClientPlatform;
}

/** Operations implemented by the Factory facade. */
export const clientAccessOperations = {
  requestClientAccess: operation<RequestClientAccessInput, ClientAccessGrant>()({
    method: "POST",
    path: "/api/client-access/requests",
    body: "json",
  }),
  listClients: operation<never, readonly FactoryClient[]>()({
    method: "GET",
    path: "/api/host/clients",
  }),
  approveClient: operation<never, FactoryClient>()({
    method: "POST",
    path: "/api/host/clients/:id/approve",
  }),
  denyClient: operation<never, FactoryClient>()({
    method: "POST",
    path: "/api/host/clients/:id/deny",
  }),
  revokeClient: operation<never, FactoryClient>()({
    method: "POST",
    path: "/api/host/clients/:id/revoke",
  }),
  getHostLifecycle: operation<never, HostLifecycle>()({
    method: "GET",
    path: "/api/host/lifecycle",
  }),
};

/** Operations answered by the server around the facade. */
export const clientAccessServerOperations = {
  getProtocol: operation<never, ProtocolDescriptor>()({ method: "GET", path: "/api/protocol" }),
  getClientScope: operation<never, ClientScope>()({ method: "GET", path: "/api/client-access" }),
  disconnectClient: operation<never, FactoryClient>()({
    method: "POST",
    path: "/api/client-access/disconnect",
  }),
  getPublicCertificate: operation<never, string>()({
    method: "GET",
    path: "/factory-ca.pem",
    answer: "text",
  }),
  getRemoteAccess: operation<never, RemoteAccessStatus>()({
    method: "GET",
    path: "/api/host/remote-access",
  }),
  setRemoteAccess: operation<{ enabled: boolean }, RemoteAccessStatus>()({
    method: "PUT",
    path: "/api/host/remote-access",
    body: "json",
  }),
  getRemoteAccessCertificate: operation<never, string>()({
    method: "GET",
    path: "/api/host/remote-access/certificate",
    answer: "text",
  }),
  createPhonePairing: operation<never, PhonePairing>()({
    method: "POST",
    path: "/api/host/phone-pairing",
  }),
  redeemPhonePairing: operation<RedeemPhonePairingInput, ClientAccessGrant>()({
    method: "POST",
    path: "/api/client-access/phone-pairing",
    body: "json",
  }),
};
