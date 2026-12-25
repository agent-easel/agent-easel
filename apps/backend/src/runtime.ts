import * as Effect from "effect/Effect";
import { reportDiagnostic } from "./runtime-report-diagnostic.ts";
import { blockIdArgument } from "./runtime-block-id.ts";
import type { RuntimeReply, RuntimeReport } from "./runtime-types.ts";

function blockUpdate(input: unknown): { publicId: string; report: RuntimeReport } | RuntimeReply {
  const publicId = blockIdArgument(input, ["to", "exit", "message", "needsInput"]);
  if (typeof publicId !== "string") return publicId;
  const fields = (input as { arguments: Record<string, unknown> }).arguments;
  if (fields.to === "waiting") return { code: "WAITING_RETIRED" };
  if (fields.to !== "working" && fields.to !== "finished") return { code: "INVALID_ARGUMENT" };
  if ("exit" in fields && typeof fields.exit !== "string") return { code: "INVALID_ARGUMENT" };
  if ("message" in fields && typeof fields.message !== "string")
    return { code: "INVALID_ARGUMENT" };
  const needsInput = fields.needsInput ?? false;
  if (typeof needsInput !== "boolean" || (needsInput && fields.to !== "working"))
    return { code: "INVALID_ARGUMENT" };
  return {
    publicId,
    report: {
      status: fields.to,
      ...("exit" in fields ? { exit: fields.exit as string } : {}),
      ...("message" in fields ? { message: fields.message as string } : {}),
      ...(needsInput ? { needsInput } : {}),
    },
  };
}

/** Factory MCP operations. The Runner resolves the Block id and owns acceptance; Run title
 * generation owns title submissions. */
export function createRuntime(
  update: (publicId: string, report: RuntimeReport) => Effect.Effect<RuntimeReply, unknown>,
  read: (
    kind: "block" | "run" | "image" | "conditionArrivals" | "join" | "subflowInvocations",
    input: unknown,
  ) => Effect.Effect<RuntimeReply, unknown>,
  setRunTitle: (input: unknown) => Effect.Effect<RuntimeReply, unknown>,
) {
  return {
    title: setRunTitle,
    block: (input: unknown) => read("block", input),
    run: (input: unknown) => read("run", input),
    image: (input: unknown) => read("image", input),
    subflowInvocations: (input: unknown) => read("subflowInvocations", input),
    conditionArrivals: (input: unknown) => read("conditionArrivals", input),
    join: (input: unknown) => read("join", input),
    submit: Effect.fn(function* (input: unknown) {
      const call = blockUpdate(input);
      if ("code" in call) return reportDiagnostic(call);
      const reply = yield* update(call.publicId, call.report).pipe(
        Effect.catchCause(() => Effect.succeed<RuntimeReply>({ code: "RUNTIME_UNAVAILABLE" })),
      );
      return reportDiagnostic(reply);
    }),
  };
}

/** The runtime boundary as composed into FactoryService. */
export type RuntimeReports = ReturnType<typeof createRuntime>;
