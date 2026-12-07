import type { OperationDefinition, OperationOutput } from "@agent-easel/contracts";
import {
  callOperation,
  OperationFailure,
  type CallOptions,
  type ServerEndpoint,
} from "./pinned-client.ts";
import { AccessFailure, type ServerAccess } from "./server-access.ts";

export type PairedRejection = (pairing: string) => Promise<void>;

let rejection: PairedRejection | undefined;

export function watchPairedRejections(watcher: PairedRejection): () => void {
  rejection = watcher;
  return () => {
    if (rejection === watcher) rejection = undefined;
  };
}

const refused = (cause: unknown) =>
  cause instanceof OperationFailure && cause.error.code === "unauthorized";

export async function callPaired<D extends OperationDefinition>(
  access: ServerAccess,
  definition: D,
  options: CallOptions<D> = {},
): Promise<OperationOutput<D>> {
  const stored = await access.stored();
  if (!stored) throw new AccessFailure("no-credential");
  let unreachable: AccessFailure | undefined;
  for (const origin of stored.origins) {
    const endpoint: ServerEndpoint = { origin, fingerprint: stored.fingerprint };
    try {
      return await callOperation(access, endpoint, definition, {
        ...options,
        credential: options.credential ?? "attach",
      });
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
