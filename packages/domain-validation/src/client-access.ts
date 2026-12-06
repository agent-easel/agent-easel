import type {
  ClientKind,
  ClientPlatform,
  ProtocolCompatibility,
  ProtocolDescriptor,
  RequestClientAccessInput,
  Result,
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

/** A label only helps the owner recognize a request; it never grants access. */
export function validateClientAccessRequest(input: unknown): Result<RequestClientAccessInput> {
  const record = typeof input === "object" && input !== null ? input : {};
  const label = "label" in record && typeof record.label === "string" ? record.label.trim() : "";
  const kind = "kind" in record ? record.kind : undefined;
  const platform = "platform" in record ? record.platform : undefined;
  const control = Array.from({ length: label.length }, (_, index) => label.charCodeAt(index)).some(
    (code) => code < 0x20,
  );
  if (label.length === 0 || label.length > CLIENT_LABEL_LIMIT || control)
    return invalid(
      "invalid_label",
      "label",
      `Name this device in 1–${CLIENT_LABEL_LIMIT} characters.`,
    );
  if (!clientKinds.includes(kind as ClientKind))
    return invalid("invalid_kind", "kind", "Client kind must be desktop, browser or phone.");
  if (kind === "phone") {
    if (!clientPlatforms.includes(platform as ClientPlatform))
      return invalid("invalid_platform", "platform", "A phone's platform must be ios or android.");
    return { ok: true, value: { label, kind, platform: platform as ClientPlatform } };
  }
  if (platform !== undefined)
    return invalid("invalid_platform", "platform", "Only a phone names a platform.");
  return { ok: true, value: { label, kind: kind as "desktop" | "browser" } };
}
