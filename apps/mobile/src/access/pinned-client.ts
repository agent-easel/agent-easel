import {
  operationPath,
  type OperationDefinition,
  type OperationError,
  type OperationOutput,
  type OperationParameterValues,
  type Result,
} from "@agent-easel/contracts";
import { FACTORY_PROTOCOL } from "@agent-easel/domain-validation";
import type { CredentialUse, PinnedRequest, ServerAccess } from "./server-access.ts";

export const PHONE_MINIMUM_SERVER_PROTOCOL = 30;

export interface ServerEndpoint {
  readonly origin: string;
  readonly fingerprint: string;
}

export class OperationFailure extends Error {
  readonly error: OperationError;

  constructor(error: OperationError) {
    super(error.message);
    this.error = error;
  }
}

export class UnexpectedReply extends Error {
  constructor() {
    super("That address answered, but not as an AgentEasel server.");
  }
}

export interface CallOptions<D extends OperationDefinition> {
  readonly values?: OperationParameterValues<D>;
  readonly input?: unknown;
  readonly credential?: CredentialUse;
  readonly store?: PinnedRequest["store"];
}

function parseResult(body: string): Result<unknown> | undefined {
  try {
    const parsed = JSON.parse(body) as unknown;
    return typeof parsed === "object" && parsed !== null && "ok" in parsed
      ? (parsed as Result<unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export async function callOperation<D extends OperationDefinition>(
  access: ServerAccess,
  endpoint: ServerEndpoint,
  definition: D,
  options: CallOptions<D> = {},
): Promise<OperationOutput<D>> {
  const values = (options.values ?? []) as OperationParameterValues<D>;
  const json = definition.body === "json";
  const reply = await access.send({
    origin: endpoint.origin,
    fingerprint: endpoint.fingerprint,
    method: definition.method,
    path: operationPath(definition, ...values),
    headers: {
      accept: "application/json",
      "x-factory-protocol": String(FACTORY_PROTOCOL),
      "x-factory-protocol-minimum": String(PHONE_MINIMUM_SERVER_PROTOCOL),
      ...(definition.method === "GET" ? {} : { "x-factory-request": "1" }),
      ...(json ? { "content-type": "application/json" } : {}),
    },
    ...(json ? { body: JSON.stringify(options.input) } : {}),
    credential: options.credential ?? "none",
    ...(options.store ? { store: options.store } : {}),
  });
  const result = parseResult(reply.body);
  if (!result) throw new UnexpectedReply();
  if (!result.ok) throw new OperationFailure(result.error);
  return result.value;
}
