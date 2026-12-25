import type { OperationDefinition, OperationOutput } from "@agent-easel/contracts";
import { answersKnownUnder, type KnownAnswers } from "./known-answers.ts";
import { storedOrigins } from "./pairing-record.ts";
import {
  callOperation,
  callOperationBytes,
  OperationFailure,
  type CallOptions,
  type ServerEndpoint,
} from "./pinned-client.ts";
import type { ReachabilityReport } from "./reachability.ts";
import { AccessFailure, type ServerAccess } from "./server-access.ts";

type PairedRejection = (pairing: string) => Promise<void>;

let rejection: PairedRejection | undefined;

export function watchPairedRejections(watcher: PairedRejection): () => void {
  rejection = watcher;
  return () => {
    if (rejection === watcher) rejection = undefined;
  };
}

type PairedReachability = () => ReachabilityReport;

let reachability: PairedReachability | undefined;

export function watchPairedReachability(tracker: PairedReachability): () => void {
  reachability = tracker;
  return () => {
    if (reachability === tracker) reachability = undefined;
  };
}

const refused = (cause: unknown) =>
  cause instanceof OperationFailure && cause.error.code === "unauthorized";

function reportOutcome(report: ReachabilityReport | undefined, cause: unknown) {
  if (cause instanceof AccessFailure) {
    if (cause.kind === "unreachable") report?.("unreachable");
    return;
  }
  report?.("answered");
}

async function callOnEveryOrigin<D extends OperationDefinition, T>(
  access: ServerAccess,
  options: CallOptions<D>,
  answer: (endpoint: ServerEndpoint, answers: KnownAnswers) => Promise<T>,
): Promise<T> {
  const report = reachability?.();
  try {
    const value = await tryEveryOrigin(access, options, answer);
    report?.("answered");
    return value;
  } catch (cause) {
    reportOutcome(report, cause);
    throw cause;
  }
}

async function tryEveryOrigin<D extends OperationDefinition, T>(
  access: ServerAccess,
  options: CallOptions<D>,
  answer: (endpoint: ServerEndpoint, answers: KnownAnswers) => Promise<T>,
): Promise<T> {
  const stored = await access.stored();
  if (!stored) throw new AccessFailure("no-credential");
  const answers = answersKnownUnder(access, stored);
  let unreachable: AccessFailure | undefined;
  for (const origin of storedOrigins(stored)) {
    const endpoint: ServerEndpoint = { origin, fingerprint: stored.fingerprint };
    try {
      return await answer(endpoint, answers);
    } catch (cause) {
      if (cause instanceof AccessFailure && cause.kind === "unreachable") {
        unreachable ??= cause;
        continue;
      }
      if (refused(cause) && (options.credential ?? "attach") === "attach")
        void rejection?.(stored.record).catch(() => undefined);
      throw cause;
    }
  }
  throw unreachable ?? new AccessFailure("unreachable");
}

const attached = <D extends OperationDefinition>(options: CallOptions<D>) => ({
  ...options,
  credential: options.credential ?? ("attach" as const),
});

export async function callPaired<D extends OperationDefinition>(
  access: ServerAccess,
  definition: D,
  options: CallOptions<D> = {},
): Promise<OperationOutput<D>> {
  const call = attached(options);
  return callOnEveryOrigin(access, call, (endpoint, answers) =>
    callOperation(access, endpoint, definition, { ...call, answers }),
  );
}

export function callPairedBytes<D extends OperationDefinition>(
  access: ServerAccess,
  definition: D,
  options: CallOptions<D> = {},
): Promise<Uint8Array> {
  const call = attached(options);
  return callOnEveryOrigin(access, call, (endpoint) =>
    callOperationBytes(access, endpoint, definition, call),
  );
}
