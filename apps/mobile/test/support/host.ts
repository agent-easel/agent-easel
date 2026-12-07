import type { ClientAccessStatus, ClientPlatform, Result } from "@agent-easel/contracts";
import {
  AccessFailure,
  type PinnedBytesResponse,
  type PinnedRequest,
  type PinnedResponse,
  type ServerAccess,
  type StoredConnection,
} from "../../src/access/server-access.ts";

type Listener = { fingerprint: string; reachable: boolean };
type Client = {
  id: string;
  label: string;
  platform: ClientPlatform;
  status: ClientAccessStatus;
  decidedAt: string | null;
};

const UNAUTHORIZED: Readonly<Record<string, string>> = {
  none: "This client is not approved. Request access and approve it on the AgentEasel host.",
  pending: "Waiting for approval on the AgentEasel host.",
  denied: "The AgentEasel host denied this client. Request access again if this was a mistake.",
  revoked: "The AgentEasel host revoked this client's access.",
  approved: "",
};

const json = (status: number, result: Result<unknown>): PinnedResponse => ({
  status,
  body: JSON.stringify(result),
});

const unauthorized = (message: string) =>
  json(401, { ok: false, error: { code: "unauthorized", message, issues: [] } });

const parsedInput = (request: PinnedRequest) =>
  JSON.parse(request.body ?? "{}") as Partial<Record<string, string>>;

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
  holdProduct: Promise<void> | undefined;
  holdScope: Promise<void> | undefined;
  refusing = false;
  onRefusal: (() => void) | undefined;
  private decisions = 0;

  listen(origin: string, fingerprint: string, reachable = true) {
    this.listeners.set(origin, { fingerprint, reachable });
    return this;
  }

  issueCode(token: string) {
    this.codes.add(token);
    return this;
  }

  decide(status: ClientAccessStatus) {
    const decidedAt = new Date(Date.UTC(2026, 11, 6, 14, 10 + this.decisions++)).toISOString();
    for (const client of this.clients.values()) {
      if (client.status === "revoked" || client.status === "denied") continue;
      client.status = status;
      client.decidedAt = decidedAt;
    }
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

  async sendBytes(request: PinnedRequest): Promise<PinnedBytesResponse> {
    const reply = await this.send(request);
    return { status: reply.status, body: new TextEncoder().encode(reply.body) };
  }

  private answer(request: PinnedRequest, credential: string | undefined): Promise<PinnedResponse> {
    switch (request.path) {
      case "/api/protocol":
        return Promise.resolve(json(200, { ok: true, value: this.protocol }));
      case "/api/client-access":
        return this.scope(credential);
      case "/api/run-navigation":
      case "/api/client-access/disconnect":
        return this.product(request.path, credential);
      case "/api/client-access/phone-pairing":
        return this.redeem(request);
      default:
        return Promise.resolve(this.grant(parsedInput(request)));
    }
  }

  private async scope(credential: string | undefined) {
    const client = credential === undefined ? undefined : this.clients.get(credential);
    const reply = json(200, {
      ok: true,
      value: {
        scope: "remote",
        access: client ? { status: client.status, client } : { status: "none" },
      },
    });
    if (this.holdScope) await this.holdScope;
    return reply;
  }

  private async redeem(request: PinnedRequest) {
    const input = parsedInput(request);
    if (this.holdRedeem) await this.holdRedeem;
    return this.codes.delete(input.token ?? "")
      ? this.grant(input)
      : unauthorized(
          "This pairing code expired or was already used. Choose New code on the AgentEasel host and scan again.",
        );
  }

  private async product(path: string, credential: string | undefined) {
    if (path === "/api/run-navigation" && this.holdProduct) await this.holdProduct;
    const client = credential === undefined ? undefined : this.clients.get(credential);
    if (this.refusing || client?.status !== "approved") {
      this.onRefusal?.();
      return unauthorized(UNAUTHORIZED[client?.status ?? "none"] ?? "");
    }
    if (path === "/api/client-access/disconnect") client.status = "revoked";
    return json(200, { ok: true, value: path === "/api/run-navigation" ? [] : client });
  }

  private grant(input: Partial<Record<string, string>>) {
    const credential = `credential-${++this.issued}`;
    const client: Client = {
      id: `client-${this.issued}`,
      label: input.label ?? "",
      platform: input.platform as ClientPlatform,
      status: "pending",
      decidedAt: null,
    };
    this.clients.set(credential, client);
    return json(201, { ok: true, value: { client, credential } });
  }
}
