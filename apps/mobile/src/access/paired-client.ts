import type { OperationDefinition, OperationOutput } from "@agent-easel/contracts";
import { nativeServerAccess } from "./native-server-access.ts";
import { callOperation, type CallOptions } from "./pinned-client.ts";
import { AccessFailure, type ServerAccess, type StoredConnection } from "./server-access.ts";

const isUnreachable = (cause: unknown) =>
  cause instanceof AccessFailure && cause.kind === "unreachable";

export async function callPaired<D extends OperationDefinition>(
  definition: D,
  options: CallOptions<D> = {},
  access: ServerAccess = nativeServerAccess,
): Promise<OperationOutput<D>> {
  const stored: StoredConnection | undefined = await access.stored();
  if (!stored) throw new AccessFailure("no-credential");
  let unreachable: AccessFailure | undefined;
  for (const origin of stored.origins) {
    try {
      return await callOperation(access, { origin, fingerprint: stored.fingerprint }, definition, {
        ...options,
        credential: options.credential ?? "attach",
      });
    } catch (cause) {
      if (!isUnreachable(cause)) throw cause;
      unreachable ??= cause as AccessFailure;
    }
  }
  throw unreachable!;
}
