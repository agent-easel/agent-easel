import {
  operationPath,
  type OperationDefinition,
  type OperationError,
  type OperationOutput,
  type OperationParameterValues,
  type RawBody,
  type Result,
} from "@agent-easel/contracts";
import { FACTORY_PROTOCOL } from "@agent-easel/domain-validation";
import type { KnownAnswers } from "./known-answers.ts";
import type { CredentialUse, PinnedRequest, ServerAccess } from "./server-access.ts";

export const PHONE_MINIMUM_SERVER_PROTOCOL = 29;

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
  readonly answers?: KnownAnswers;
}

const NOT_MODIFIED = 304;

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

function requestOf<D extends OperationDefinition>(
  definition: D,
  endpoint: ServerEndpoint,
  options: CallOptions<D>,
): PinnedRequest {
  const values = (options.values ?? []) as OperationParameterValues<D>;
  const staged = definition.body === "bytes" ? (options.input as RawBody) : undefined;
  return {
    origin: endpoint.origin,
    fingerprint: endpoint.fingerprint,
    method: definition.method,
    path: operationPath(definition, ...values),
    headers: {
      accept:
        definition.answer === "bytes"
          ? "image/png, image/jpeg, image/gif, image/webp"
          : "application/json",
      "x-factory-protocol": String(FACTORY_PROTOCOL),
      "x-factory-protocol-minimum": String(PHONE_MINIMUM_SERVER_PROTOCOL),
      ...(definition.method === "GET" ? {} : { "x-factory-request": "1" }),
      ...(definition.body === "json" ? { "content-type": "application/json" } : {}),
      ...(staged === undefined ? {} : { "content-type": staged.mimeType }),
    },
    ...(definition.body === "json" ? { body: JSON.stringify(options.input) } : {}),
    ...(staged === undefined ? {} : { bodyBytes: staged.data }),
    credential: options.credential ?? "none",
    ...(options.store ? { store: options.store } : {}),
  };
}

const onlyIfChanged = (request: PinnedRequest, etag: string): PinnedRequest => ({
  ...request,
  headers: { ...request.headers, "if-none-match": etag },
});

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export async function callOperationBytes<D extends OperationDefinition>(
  access: ServerAccess,
  endpoint: ServerEndpoint,
  definition: D,
  options: CallOptions<D> = {},
): Promise<Uint8Array> {
  const reply = await access.sendBytes(requestOf(definition, endpoint, options));
  if (reply.status >= 200 && reply.status < 300) return reply.body;
  const result = parseResult(text(reply.body));
  if (result && !result.ok) throw new OperationFailure(result.error);
  throw new UnexpectedReply();
}

export async function callOperation<D extends OperationDefinition>(
  access: ServerAccess,
  endpoint: ServerEndpoint,
  definition: D,
  options: CallOptions<D> = {},
): Promise<OperationOutput<D>> {
  const request = requestOf(definition, endpoint, options);
  const answers = request.method === "GET" ? options.answers : undefined;
  const known = answers?.find(request.path);
  const reply = await access.send(known ? onlyIfChanged(request, known.etag) : request);
  if (known && reply.status === NOT_MODIFIED) return known.value;
  const result = parseResult(reply.body);
  if (!result) throw new UnexpectedReply();
  if (!result.ok) throw new OperationFailure(result.error);
  if (reply.etag) answers?.keep(request.path, { etag: reply.etag, value: result.value });
  return result.value;
}
