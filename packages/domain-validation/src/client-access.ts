import {
  PHONE_PAIRING_LINK,
  type ClientKind,
  type ClientPlatform,
  type PhonePairingPayload,
  type ProtocolCompatibility,
  type ProtocolDescriptor,
  type RedeemPhonePairingInput,
  type RequestClientAccessInput,
  type Result,
} from "@agent-easel/contracts";

/**
 * Factory client/server wire protocol. Raise `FACTORY_PROTOCOL` for any change a
 * peer must understand; raise the minimum only when older peers can no longer
 * interoperate safely. Application release numbers never decide compatibility.
 */
export const FACTORY_PROTOCOL = 29;
export const FACTORY_MINIMUM_PEER_PROTOCOL = 27;
export const FACTORY_MINIMUM_SERVER_PROTOCOL = 28;

export const CLIENT_LABEL_LIMIT = 80;

/** Decides, before product operations, which side of an unsupported pair must update. */
export function protocolCompatibility(
  client: Pick<ProtocolDescriptor, "protocol" | "minimumPeerProtocol">,
  server: Pick<ProtocolDescriptor, "protocol" | "minimumPeerProtocol">,
): ProtocolCompatibility {
  if (client.protocol < server.minimumPeerProtocol)
    return {
      kind: "update-client",
      message: `This client speaks AgentEasel protocol ${client.protocol}; the server requires at least ${server.minimumPeerProtocol}. Update this client.`,
    };
  if (server.protocol < client.minimumPeerProtocol)
    return {
      kind: "update-server",
      message: `The server speaks AgentEasel protocol ${server.protocol}; this client requires at least ${client.minimumPeerProtocol}. Update the AgentEasel server on its host.`,
    };
  return { kind: "compatible" };
}

const clientKinds: readonly ClientKind[] = ["desktop", "browser", "phone"];
const clientPlatforms: readonly ClientPlatform[] = ["ios", "android"];

const invalid = (code: string, path: string, message: string): Result<never> => ({
  ok: false,
  error: { code: "validation", message, issues: [{ code, path, message }] },
});

const field = (record: object, name: string): unknown =>
  name in record ? (record as Record<string, unknown>)[name] : undefined;

function clientLabel(value: unknown): Result<string> {
  const label = typeof value === "string" ? value.trim() : "";
  const control = Array.from({ length: label.length }, (_, index) => label.charCodeAt(index)).some(
    (code) => code < 0x20,
  );
  if (label.length === 0 || label.length > CLIENT_LABEL_LIMIT || control)
    return invalid(
      "invalid_label",
      "label",
      `Name this device in 1–${CLIENT_LABEL_LIMIT} characters.`,
    );
  return { ok: true, value: label };
}

const phonePlatform = (value: unknown): Result<ClientPlatform> =>
  clientPlatforms.includes(value as ClientPlatform)
    ? { ok: true, value: value as ClientPlatform }
    : invalid("invalid_platform", "platform", "A phone's platform must be ios or android.");

/** A label only helps the owner recognize a request; it never grants access. */
export function validateClientAccessRequest(input: unknown): Result<RequestClientAccessInput> {
  const record = typeof input === "object" && input !== null ? input : {};
  const label = clientLabel(field(record, "label"));
  const kind = field(record, "kind");
  const platform = field(record, "platform");
  if (!label.ok) return label;
  if (!clientKinds.includes(kind as ClientKind))
    return invalid("invalid_kind", "kind", "Client kind must be desktop, browser or phone.");
  if (kind === "phone") {
    const parsed = phonePlatform(platform);
    return parsed.ok
      ? { ok: true, value: { label: label.value, kind, platform: parsed.value } }
      : parsed;
  }
  if (platform !== undefined)
    return invalid("invalid_platform", "platform", "Only a phone names a platform.");
  return { ok: true, value: { label: label.value, kind: kind as "desktop" | "browser" } };
}

const pairingToken = /^[A-Za-z0-9_-]{43}$/;
const pairingFingerprint = /^[0-9A-F]{64}$/;

export function phonePairingLink({ addresses, fingerprint, token }: PhonePairingPayload): string {
  const query = new URLSearchParams();
  for (const address of addresses) query.append("address", address);
  query.set("fingerprint", fingerprint.replaceAll(":", ""));
  query.set("token", token);
  return `${PHONE_PAIRING_LINK}?${query.toString()}`;
}

const colonFingerprint = (hex: string) => hex.toUpperCase().match(/../g)!.join(":");

export interface ServerAddress {
  readonly origin: string;
  readonly expectedFingerprint: string | null;
}

export function parseServerAddress(address: string): ServerAddress | undefined {
  const text = address.trim();
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  const expected = /^#sha256=([0-9A-Fa-f:]{64,95})$/.exec(url.hash)?.[1]?.replaceAll(":", "");
  return {
    origin: url.origin,
    expectedFingerprint:
      expected && pairingFingerprint.test(expected.toUpperCase())
        ? colonFingerprint(expected)
        : null,
  };
}

export function parsePhonePairingLink(link: string): PhonePairingPayload | undefined {
  const [base, search] = link.trim().split("?", 2);
  if (base !== PHONE_PAIRING_LINK || search === undefined) return undefined;
  const query = new URLSearchParams(search);
  const addresses = query.getAll("address");
  const fingerprint = query.get("fingerprint")?.toUpperCase() ?? "";
  const token = query.get("token") ?? "";
  const secure = (address: string) =>
    URL.canParse(address) && new URL(address).protocol === "https:";
  if (addresses.length === 0 || !addresses.every(secure)) return undefined;
  if (!pairingFingerprint.test(fingerprint) || !pairingToken.test(token)) return undefined;
  return { addresses, fingerprint: colonFingerprint(fingerprint), token };
}

export function validatePhonePairingRedemption(input: unknown): Result<RedeemPhonePairingInput> {
  const record = typeof input === "object" && input !== null ? input : {};
  const token = field(record, "token");
  const label = clientLabel(field(record, "label"));
  const platform = phonePlatform(field(record, "platform"));
  if (typeof token !== "string" || !pairingToken.test(token))
    return invalid("invalid_token", "token", "Scan the pairing code shown on the AgentEasel host.");
  if (!label.ok) return label;
  if (!platform.ok) return platform;
  return { ok: true, value: { token, label: label.value, platform: platform.value } };
}
