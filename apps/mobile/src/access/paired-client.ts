import type { OperationDefinition, OperationOutput } from "@agent-easel/contracts";
import { callOperation, type CallOptions, type ServerEndpoint } from "./pinned-client.ts";
import { AccessFailure, type ServerAccess } from "./server-access.ts";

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
      throw cause;
    }
  }
  throw unreachable ?? new AccessFailure("unreachable");
}
