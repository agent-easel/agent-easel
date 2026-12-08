import {
  clientAccessOperations,
  clientAccessServerOperations,
  type ClientAccessStatus,
  type FactoryClient,
  type PhonePairingPayload,
} from "@agent-easel/contracts";
import { FACTORY_PROTOCOL, protocolCompatibility } from "@agent-easel/domain-validation";
import { callPaired } from "./paired-client.ts";
import {
  callOperation,
  OperationFailure,
  PHONE_MINIMUM_SERVER_PROTOCOL,
  UnexpectedReply,
  type ServerEndpoint,
} from "./pinned-client.ts";
import type { PairingScope } from "./pairing-scope.ts";
import { readPairingInput } from "./pairing-input.ts";
import { AccessFailure, type ServerAccess } from "./server-access.ts";

export interface PairedServer {
  readonly name: string;
  readonly address: string;
}

interface Pending {
  readonly origins: readonly string[];
  readonly fingerprint: string;
  readonly record: PairingRecord;
}

interface PairingRecord {
  readonly server: PairedServer;
  readonly label: string;
  readonly status: "pending" | "approved";
  readonly clientId?: string;
  readonly pairedAt?: string;
}

export type PairingState =
  | { readonly step: "idle"; readonly message?: string }
  | { readonly step: "checking" }
  | {
      readonly step: "confirm";
      readonly server: PairedServer;
      readonly fingerprint: string;
      readonly expectedFingerprint: string | null;
    }
  | { readonly step: "failed"; readonly message: string; readonly canRetry: boolean }
  | { readonly step: "waiting"; readonly server: PairedServer; readonly label: string }
  | {
      readonly step: "paired";
      readonly server: PairedServer;
      readonly label: string;
      readonly origins: readonly string[];
      readonly pairedAt?: string;
    };

export interface PairingOptions {
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly scope?: PairingScope;
}

interface Attempt {
  readonly generation: number;
  readonly abort: AbortController;
}

const APPROVAL_RECHECK_MS = 2000;

const ended: Partial<Record<ClientAccessStatus | "none", string>> = {
  denied: "Your computer denied this phone. Ask the owner to pair it again.",
  revoked: "Your computer removed this phone. Pair it again from Settings → Devices & access.",
  none: "Your computer no longer has this request. Pair the phone again.",
};

export const DISCONNECTED_MESSAGE = "This phone was disconnected on your computer.";

const DISCONNECT_UNCONFIRMED =
  "This phone is disconnected. Your computer could not confirm it, so remove it in Settings → Devices & access.";

const UNTRUSTED =
  "The server's certificate does not match the pairing code. Nothing was sent. Check that you scanned the code on your own computer.";

class PairingStopped extends Error {
  readonly canRetry: boolean;

  constructor(message: string, canRetry = false) {
    super(message);
    this.canRetry = canRetry;
  }
}

const unreachable = (origin: string) =>
  new PairingStopped(
    `Can't reach AgentEasel at ${new URL(origin).host}. Check that this phone is on the same network as your computer.`,
    true,
  );

function stopped(cause: unknown): PairingStopped {
  if (cause instanceof PairingStopped) return cause;
  if (cause instanceof OperationFailure || cause instanceof UnexpectedReply)
    return new PairingStopped(
      cause.message,
      cause instanceof OperationFailure && cause.error.code === "conflict",
    );
  if (cause instanceof AccessFailure && cause.kind === "untrusted")
    return new PairingStopped(UNTRUSTED);
  return new PairingStopped("AgentEasel could not finish pairing. Try again.", true);
}

function parseRecord(text: string): PairingRecord | undefined {
  try {
    const record = JSON.parse(text) as Partial<PairingRecord>;
    return typeof record.label === "string" &&
      typeof record.server?.name === "string" &&
      typeof record.server.address === "string" &&
      (record.status === "pending" || record.status === "approved")
      ? (record as PairingRecord)
      : undefined;
  } catch {
    return undefined;
  }
}

function paired(record: PairingRecord, origins: readonly string[]): PairingState {
  return {
    step: "paired",
    server: record.server,
    label: record.label,
    origins,
    ...(record.pairedAt === undefined ? {} : { pairedAt: record.pairedAt }),
  };
}

const isIpAddress = (host: string) => /^[\d.]+$/.test(host) || host.startsWith("[");

function serverOf(addresses: readonly string[], used: string): PairedServer {
  const named = addresses
    .map((address) => new URL(address).hostname)
    .find((host) => !isIpAddress(host));
  return { name: named ?? new URL(used).hostname, address: new URL(used).host };
}

export class PairingSession {
  private current_: PairingState = { step: "idle" };
  private readonly listeners = new Set<() => void>();
  private readonly access: ServerAccess;
  private readonly options: PairingOptions;
  private generation = 0;
  private attempt: Attempt | undefined;
  private settled: Promise<void> = Promise.resolve();
  private lastInput = "";
  private confirming: ServerEndpoint | undefined;
  private readonly rejections = new Map<string, Promise<void>>();

  constructor(access: ServerAccess, options: PairingOptions) {
    this.access = access;
    this.options = options;
  }

  get state(): PairingState {
    return this.current_;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(state: PairingState) {
    const crossing = this.current_.step === "paired" || state.step === "paired";
    this.current_ = state;
    if (crossing) this.options.scope?.advance();
    for (const listener of this.listeners) listener();
  }

  async restore() {
    const stored = await this.access.stored();
    const record = stored && parseRecord(stored.record);
    if (!stored || !record) {
      if (stored) await this.access.forget();
      return;
    }
    if (record.status === "approved") {
      this.set(paired(record, stored.origins));
      return;
    }
    const pending: Pending = { origins: stored.origins, fingerprint: stored.fingerprint, record };
    this.begin((attempt) => this.awaitApproval(attempt, pending));
    this.set({ step: "waiting", server: record.server, label: record.label });
  }

  submit(text: string) {
    this.lastInput = text;
    const input = readPairingInput(text);
    if (input.kind === "payload") this.begin((attempt) => this.redeem(attempt, input.payload));
    else if (input.kind === "address")
      this.begin((attempt) => this.inspect(attempt, input.origin, input.expectedFingerprint));
    else {
      this.end();
      this.set({ step: "failed", message: input.message, canRetry: false });
    }
  }

  confirm() {
    const endpoint = this.confirming;
    if (this.current_.step !== "confirm" || !endpoint) return;
    this.begin((attempt) => this.request(attempt, endpoint));
  }

  retry() {
    this.submit(this.lastInput);
  }

  async cancel() {
    this.end();
    this.set({ step: "idle" });
    await this.access.forget();
  }

  private end() {
    this.generation++;
    this.confirming = undefined;
    this.attempt?.abort.abort();
    this.attempt = undefined;
  }

  private begin(run: (attempt: Attempt) => Promise<void>) {
    this.end();
    const attempt: Attempt = { generation: this.generation, abort: new AbortController() };
    this.attempt = attempt;
    this.settled = this.settled.then(async () => {
      if (!this.current(attempt)) return;
      try {
        await run(attempt);
      } catch (cause) {
        if (!this.current(attempt)) return;
        await this.access.forget();
        const { message, canRetry } = stopped(cause);
        this.set({ step: "failed", message, canRetry });
        return;
      }
      if (!this.current(attempt)) await this.access.forget();
    });
  }

  private current(attempt: Attempt) {
    return attempt.generation === this.generation;
  }

  private async compatible(endpoint: ServerEndpoint) {
    const server = await callOperation(
      this.access,
      endpoint,
      clientAccessServerOperations.getProtocol,
    );
    const compatibility = protocolCompatibility(
      { protocol: FACTORY_PROTOCOL, minimumPeerProtocol: PHONE_MINIMUM_SERVER_PROTOCOL },
      server,
    );
    if (compatibility.kind !== "compatible") throw new PairingStopped(compatibility.message);
  }

  private async reachable(addresses: readonly string[], fingerprint: string) {
    let first: PairingStopped | undefined;
    for (const origin of addresses) {
      const endpoint: ServerEndpoint = { origin, fingerprint };
      try {
        await this.compatible(endpoint);
        return endpoint;
      } catch (cause) {
        if (!(cause instanceof AccessFailure && cause.kind === "unreachable")) throw cause;
        first ??= unreachable(origin);
      }
    }
    throw first ?? stopped(undefined);
  }

  private async inspect(attempt: Attempt, origin: string, expectedFingerprint: string | null) {
    this.set({ step: "checking" });
    let fingerprint: string;
    try {
      fingerprint = await this.access.presentedFingerprint(origin);
    } catch (cause) {
      throw cause instanceof AccessFailure && cause.kind === "unreachable"
        ? unreachable(origin)
        : cause;
    }
    if (!this.current(attempt)) return;
    this.confirming = { origin, fingerprint };
    this.set({
      step: "confirm",
      server: serverOf([origin], origin),
      fingerprint,
      expectedFingerprint,
    });
  }

  private async request(attempt: Attempt, endpoint: ServerEndpoint) {
    this.set({ step: "checking" });
    await this.compatible(endpoint);
    if (!this.current(attempt)) return;
    const label = this.access.deviceLabel;
    const record: PairingRecord = {
      server: serverOf([endpoint.origin], endpoint.origin),
      label,
      status: "pending",
    };
    await callOperation(this.access, endpoint, clientAccessOperations.requestClientAccess, {
      input: { label, kind: "phone", platform: this.access.platform },
      credential: "capture",
      store: { origins: [endpoint.origin], record: JSON.stringify(record) },
    });
    await this.waitFor(attempt, {
      origins: [endpoint.origin],
      fingerprint: endpoint.fingerprint,
      record,
    });
  }

  private async redeem(attempt: Attempt, payload: PhonePairingPayload) {
    this.set({ step: "checking" });
    const endpoint = await this.reachable(payload.addresses, payload.fingerprint);
    if (!this.current(attempt)) return;
    const label = this.access.deviceLabel;
    const record: PairingRecord = {
      server: serverOf(payload.addresses, endpoint.origin),
      label,
      status: "pending",
    };
    await callOperation(this.access, endpoint, clientAccessServerOperations.redeemPhonePairing, {
      input: { token: payload.token, label, platform: this.access.platform },
      credential: "capture",
      store: { origins: payload.addresses, record: JSON.stringify(record) },
    });
    const preferred = [
      endpoint.origin,
      ...payload.addresses.filter((origin) => origin !== endpoint.origin),
    ];
    await this.waitFor(attempt, { origins: preferred, fingerprint: payload.fingerprint, record });
  }

  private async waitFor(attempt: Attempt, pending: Pending) {
    if (!this.current(attempt)) return;
    this.set({ step: "waiting", server: pending.record.server, label: pending.record.label });
    await this.awaitApproval(attempt, pending);
  }

  private async recheck(
    pending: Pick<Pending, "origins" | "fingerprint">,
  ): Promise<{ status: ClientAccessStatus | "none"; client?: FactoryClient } | undefined> {
    for (const origin of pending.origins) {
      try {
        const scope = await callOperation(
          this.access,
          { origin, fingerprint: pending.fingerprint },
          clientAccessServerOperations.getClientScope,
          { credential: "attach" },
        );
        if (scope.scope !== "remote" || scope.access.status === "none") return { status: "none" };
        return { status: scope.access.status, client: scope.access.client };
      } catch (cause) {
        if (!(cause instanceof AccessFailure && cause.kind === "unreachable")) throw cause;
      }
    }
    return undefined;
  }

  private async awaitApproval(attempt: Attempt, pending: Pending) {
    while (this.current(attempt)) {
      await this.options.wait(APPROVAL_RECHECK_MS, attempt.abort.signal);
      if (!this.current(attempt)) return;
      const checked = await this.recheck(pending);
      if (!this.current(attempt)) return;
      if (checked !== undefined && checked.status !== "pending")
        return this.settle(attempt, pending, checked.status, checked.client);
    }
  }

  private async settle(
    attempt: Attempt,
    pending: Pending,
    status: ClientAccessStatus | "none",
    client: FactoryClient | undefined,
  ) {
    if (status !== "approved") {
      await this.access.forget();
      this.set({ step: "idle", message: ended[status]! });
      return;
    }
    const approved: PairingRecord = {
      ...pending.record,
      status: "approved",
      ...(client ? { clientId: client.id } : {}),
      ...(client?.decidedAt ? { pairedAt: client.decidedAt } : {}),
    };
    if (!(await this.access.updateRecord(JSON.stringify(approved)))) return;
    if (this.current(attempt)) this.set(paired(approved, pending.origins));
  }

  private async holds(pairing: string) {
    return this.current_.step === "paired" && (await this.access.stored())?.record === pairing;
  }

  private leave(pairing: string, message?: string) {
    const left = this.settled.then(async () => {
      if (!(await this.holds(pairing))) return;
      this.end();
      await this.access.forget();
      this.set(message === undefined ? { step: "idle" } : { step: "idle", message });
    });
    this.settled = left.catch(() => undefined);
    return left;
  }

  async disconnect() {
    const pairing = (await this.access.stored())?.record;
    if (this.current_.step !== "paired" || pairing === undefined) return;
    let message: string | undefined;
    try {
      await callPaired(this.access, clientAccessServerOperations.disconnectClient);
    } catch (cause) {
      const ended = cause instanceof OperationFailure && cause.error.code === "unauthorized";
      if (!ended) message = DISCONNECT_UNCONFIRMED;
    }
    await this.leave(pairing, message);
  }

  async verify() {
    const stored = await this.access.stored();
    if (stored) await this.credentialRejected(stored.record);
  }

  credentialRejected(pairing: string): Promise<void> {
    const known = this.rejections.get(pairing);
    if (known) return known;
    const checking = this.revoked(pairing).finally(() => this.rejections.delete(pairing));
    this.rejections.set(pairing, checking);
    return checking;
  }

  private async revoked(pairing: string) {
    const stored = await this.access.stored();
    if (!stored || !(await this.holds(pairing))) return;
    let checked: Awaited<ReturnType<PairingSession["recheck"]>>;
    try {
      checked = await this.recheck(stored);
    } catch {
      return;
    }
    if (checked === undefined || checked.status === "approved" || checked.status === "pending")
      return;
    await this.leave(pairing, DISCONNECTED_MESSAGE);
  }
}
