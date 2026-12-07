import * as Effect from "effect/Effect";
import { HttpServerResponse } from "effect/http";
import {
  clientAccessOperations,
  clientAccessServerOperations,
  type ClientAccessGrant,
  type ClientScope,
  type PhonePairing,
  type ProtocolDescriptor,
  type RemoteAccessStatus,
  type Result,
} from "@agent-easel/contracts";
import { phonePairingLink, validatePhonePairingRedemption } from "@agent-easel/domain-validation";
import { credentialCookie, requestCredential, type RequestLimiter } from "./client-transport.ts";
import { resultResponse, standardBody } from "./http-support.ts";
import type { RouteEntries } from "./route-table.ts";
import type { AgentEasel } from "./open-factory.ts";
import type { LiveTransport } from "./live-transport.ts";
import type { PhonePairingCodes } from "./phone-pairing.ts";
import { failure } from "./result.ts";

/** Host-local control of the approved-client listener. */
export interface RemoteAccessControl {
  status(): Promise<RemoteAccessStatus>;
  setEnabled(enabled: boolean): Promise<Result<RemoteAccessStatus>>;
  /** Public certificate clients pin or install; null while remote access has never started. */
  trustAnchor(): string | null;
}

const pemResponse = (pem: string | null) =>
  pem === null
    ? resultResponse(failure("not_found", "Remote access has no certificate yet."))
    : HttpServerResponse.text(pem, {
        status: 200,
        contentType: "application/x-pem-file",
        headers: {
          "cache-control": "no-store",
          "content-disposition": 'attachment; filename="agenteasel-host.pem"',
        },
      });

function grantResponse(result: Result<ClientAccessGrant>) {
  if (!result.ok) return resultResponse(result);
  const { client, credential } = result.value;
  if (client.kind !== "browser") return resultResponse(result, 201);
  return HttpServerResponse.jsonUnsafe(
    { ok: true, value: { client, credential: "" } },
    {
      status: 201,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "set-cookie": credentialCookie(credential),
      },
    },
  );
}

async function createPhonePairing(
  remote: RemoteAccessControl,
  codes: PhonePairingCodes,
): Promise<Result<PhonePairing>> {
  const { enabled, problem, addresses, certificateFingerprint } = await remote.status();
  if (!enabled || problem || !certificateFingerprint || addresses.length === 0)
    return failure("conflict", "Turn on remote access before pairing a phone.");
  const { token, expiresAt } = codes.issue();
  return {
    ok: true,
    value: {
      payload: phonePairingLink({ addresses, fingerprint: certificateFingerprint, token }),
      address: addresses[0]!,
      expiresAt: new Date(expiresAt).toISOString(),
    },
  };
}

async function redeemPhonePairing(
  factory: AgentEasel,
  codes: PhonePairingCodes,
  input: unknown,
): Promise<Result<ClientAccessGrant>> {
  const redemption = validatePhonePairingRedemption(input);
  if (!redemption.ok) return redemption;
  const { token, label, platform } = redemption.value;
  const consumed = codes.consume(token);
  if (!consumed)
    return failure(
      "unauthorized",
      "This pairing code expired or was already used. Choose New code on the AgentEasel host and scan again.",
    );
  const requested = await factory.requestClientAccess({ label, kind: "phone", platform });
  if (!requested.ok) consumed.restore();
  return requested;
}

const tooManyRequests = () =>
  Effect.succeed(
    resultResponse(
      failure("conflict", "Too many access requests from this device. Wait a minute."),
    ),
  );

/** Client-access and host-owner routes; product routes stay in `server.ts`. */
export function accessRoutes(
  factory: AgentEasel,
  protocol: ProtocolDescriptor,
  remote: RemoteAccessControl,
  limiter: RequestLimiter,
  live: Pick<LiveTransport, "closeClient">,
  pairingCodes: PhonePairingCodes,
): RouteEntries<typeof clientAccessOperations & typeof clientAccessServerOperations> {
  const promised =
    (operation: () => Promise<Result<unknown>>) =>
    (): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
      Effect.map(Effect.promise(operation), (result) => resultResponse(result));
  const boundScope = async (scope: ClientScope) => {
    const server = await factory.getServerId();
    if (!server.ok) return resultResponse(server);
    return resultResponse({
      ok: true,
      value: {
        ...scope,
        serverId: server.value,
      } satisfies ClientScope,
    });
  };
  return {
    getProtocol: {
      public: true,
      handshake: true,
      handle: () => Effect.succeed(resultResponse({ ok: true, value: protocol })),
    },
    getClientScope: {
      host: {
        handle: () => Effect.promise(() => boundScope({ scope: "host" })),
      },
      remote: {
        public: true,
        handle: ({ headers }) =>
          Effect.promise(async () => {
            const result = await factory.getClientAccess(requestCredential(headers) ?? "");
            if (!result.ok) return resultResponse(result);
            const access = result.value;
            // Only an approved client may bind cached state to this server and its theme source.
            return access.status === "approved"
              ? boundScope({ scope: "remote", access })
              : resultResponse({
                  ok: true,
                  value: { scope: "remote", access } satisfies ClientScope,
                });
          }),
      },
    },
    disconnectClient: {
      surface: "remote",
      handle: ({ headers }) =>
        Effect.map(
          Effect.promise(() => factory.disconnectClient(requestCredential(headers) ?? "")),
          (result) => {
            if (result.ok) live.closeClient(result.value.id);
            return resultResponse(result);
          },
        ),
    },
    requestClientAccess: {
      surface: "remote",
      public: true,
      body: standardBody,
      handle: ({ input, peer }) =>
        limiter.allow(peer)
          ? Effect.map(
              Effect.promise(() => factory.requestClientAccess(input)),
              grantResponse,
            )
          : tooManyRequests(),
    },
    redeemPhonePairing: {
      surface: "remote",
      public: true,
      body: standardBody,
      handle: ({ input, peer }) =>
        limiter.allow(peer)
          ? Effect.map(
              Effect.promise(() => redeemPhonePairing(factory, pairingCodes, input)),
              grantResponse,
            )
          : tooManyRequests(),
    },
    createPhonePairing: {
      surface: "host",
      handle: promised(() => createPhonePairing(remote, pairingCodes)),
    },
    getPublicCertificate: {
      surface: "remote",
      public: true,
      // Browser navigation precedes protocol negotiation. This is public trust material.
      handshake: true,
      handle: () => Effect.succeed(pemResponse(remote.trustAnchor())),
    },
    listClients: {
      surface: "host",
      handle: promised(() => factory.listClients()),
    },
    approveClient: {
      surface: "host",
      handle: ({ parameters }) => promised(() => factory.approveClient(parameters.id))(),
    },
    denyClient: {
      surface: "host",
      handle: ({ parameters }) => promised(() => factory.denyClient(parameters.id))(),
    },
    revokeClient: {
      surface: "host",
      handle: ({ parameters }) =>
        Effect.map(
          Effect.promise(() => factory.revokeClient(parameters.id)),
          (result) => {
            // Revocation ends the client's open live delivery; later requests fail authentication.
            if (result.ok) live.closeClient(parameters.id);
            return resultResponse(result);
          },
        ),
    },
    getHostLifecycle: {
      surface: "host",
      handle: promised(() => factory.getHostLifecycle()),
    },
    getRemoteAccess: {
      surface: "host",
      handle: promised(async () => ({ ok: true, value: await remote.status() })),
    },
    setRemoteAccess: {
      surface: "host",
      body: standardBody,
      handle: ({ input }) => {
        const enabled =
          typeof input === "object" && input !== null && "enabled" in input
            ? input.enabled
            : undefined;
        return typeof enabled === "boolean"
          ? promised(() => remote.setEnabled(enabled))()
          : Effect.succeed(resultResponse(failure("validation", "Send { enabled: boolean }.")));
      },
    },
    getRemoteAccessCertificate: {
      surface: "host",
      handle: () => Effect.succeed(pemResponse(remote.trustAnchor())),
    },
  };
}
