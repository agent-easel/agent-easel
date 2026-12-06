import type { ClientAccessStatus, ClientPlatform, Result } from "@agent-easel/contracts";
import {
  AccessFailure,
  type PinnedRequest,
  type PinnedResponse,
  type ServerAccess,
  type StoredConnection,
} from "../../src/access/server-access.ts";

type Listener = { fingerprint: string; reachable: boolean };
type Client = { id: string; label: string; platform: ClientPlatform; status: ClientAccessStatus };

const json = (status: number, result: Result<unknown>): PinnedResponse => ({
  status,
  body: JSON.stringify(result),
});

export class Host implements ServerAccess {
  readonly deviceLabel = "iPhone 17";
  readonly platform: ClientPlatform = "ios";
  readonly listeners = new Map<string, Listener>();
  readonly received: { method: string; path: string; body?: string; credential?: string }[] = [];
  readonly clients = new Map<string, Client>();
  protocol = { protocol: 29, minimumPeerProtocol: 27, application: "1.0.0" };
  private codes = new Set<string>();
  private slot: (StoredConnection & { credential: string }) | undefined;
  private issued = 0;
  holdRedeem: Promise<void> | undefined;

  listen(origin: string, fingerprint: string, reachable = true) {
    this.listeners.set(origin, { fingerprint, reachable });
    return this;
  }

  issueCode(token: string) {
    this.codes.add(token);
    return this;
  }

  decide(status: ClientAccessStatus) {
    for (const client of this.clients.values()) client.status = status;
  }

  storedCredential() {
    return this.slot?.credential;
  }

  presentedFingerprint(origin: string): Promise<string> {
    const listener = this.listeners.get(origin);
    if (!listener?.reachable) return Promise.reject(new AccessFailure("unreachable"));
    return Promise.resolve(listener.fingerprint);
  }

  stored(): Promise<StoredConnection | undefined> {
    if (!this.slot) return Promise.resolve(undefined);
    const { credential: _credential, ...connection } = this.slot;
    return Promise.resolve(connection);
  }

  updateRecord(record: string): Promise<boolean> {
    if (!this.slot) return Promise.resolve(false);
    this.slot = { ...this.slot, record };
    return Promise.resolve(true);
  }

  forget(): Promise<void> {
    this.slot = undefined;
    return Promise.resolve();
  }

  async send(request: PinnedRequest): Promise<PinnedResponse> {
    const listener = this.listeners.get(request.origin);
    if (!listener?.reachable) throw new AccessFailure("unreachable");
    if (listener.fingerprint !== request.fingerprint) throw new AccessFailure("untrusted");
    let credential: string | undefined;
    if (request.credential === "attach") {
      if (!this.slot || !this.slot.origins.includes(request.origin))
        throw new AccessFailure("no-credential");
      credential = this.slot.credential;
    }
    this.received.push({
      method: request.method,
      path: request.path,
      ...(request.body === undefined ? {} : { body: request.body }),
      ...(credential === undefined ? {} : { credential }),
    });
    const reply = await this.answer(request, credential);
    if (request.credential !== "capture" || reply.status !== 201) return reply;
    const granted = JSON.parse(reply.body) as { ok: true; value: { credential: string } };
    this.slot = {
      origins: request.store!.origins,
      fingerprint: request.fingerprint,
      record: request.store!.record,
      credential: granted.value.credential,
    };
    return {
      status: 201,
      body: JSON.stringify({ ...granted, value: { ...granted.value, credential: "" } }),
    };
  }

  private async answer(request: PinnedRequest, credential: string | undefined) {
    if (request.path === "/api/protocol") return json(200, { ok: true, value: this.protocol });
    if (request.path === "/api/client-access") {
      const client = credential === undefined ? undefined : this.clients.get(credential);
      return json(200, {
        ok: true,
        value: {
          scope: "remote",
          access: client ? { status: client.status, client } : { status: "none" },
        },
      });
    }
    const input = JSON.parse(request.body ?? "{}") as Partial<Record<string, string>>;
    if (request.path === "/api/client-access/phone-pairing") {
      if (this.holdRedeem) await this.holdRedeem;
      if (!this.codes.delete(input.token ?? ""))
        return json(401, {
          ok: false,
          error: {
            code: "unauthorized",
            message:
              "This pairing code expired or was already used. Choose New code on the AgentEasel host and scan again.",
            issues: [],
          },
        });
    }
    return this.grant(input);
  }

  private grant(input: Partial<Record<string, string>>) {
    const credential = `credential-${++this.issued}`;
    const client: Client = {
      id: `client-${this.issued}`,
      label: input.label ?? "",
      platform: input.platform as ClientPlatform,
      status: "pending",
    };
    this.clients.set(credential, client);
    return json(201, { ok: true, value: { client, credential } });
  }
}
