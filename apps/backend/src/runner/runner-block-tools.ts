import * as Effect from "effect/Effect";
import type {
  ConditionArrivalPage,
  FlowBlock,
  Result,
  RunDetail,
  RunImageMimeType,
} from "@agent-easel/contracts";
import {
  effectiveExits,
  exitsWithEndings,
  type ExitWithEndings,
} from "@agent-easel/domain-validation";
import type { BlockRow, ExecutionDefinitions } from "./runner-types.ts";
import type { RunStore } from "./run-store/run-store.ts";
import { OPEN_TRANSITIONS, type RuntimeReply } from "../runtime-types.ts";
import { reportDiagnostic } from "../runtime-report-diagnostic.ts";
import { blockIdArgument } from "../runtime-block-id.ts";
import type { RunImages } from "../run-images.ts";
import { capped, RUN_TEXT_CAPS } from "../run-read-text.ts";
import { REVISIT_RULE } from "./worker-payloads.ts";
import { referenceOf } from "./run-reference.ts";

type ImageRow = {
  image_id: string;
  ordinal: number;
  name: string;
  mime_type: RunImageMimeType;
  size_bytes: number;
};

const imageIdentity = (row: ImageRow): NonNullable<RuntimeReply["image"]> => ({
  imageId: row.image_id,
  ordinal: row.ordinal,
  name: row.name,
  mimeType: row.mime_type,
  sizeBytes: row.size_bytes,
});

/** The arguments each read accepts beside the Block id. */
const READ_FIELDS = {
  block: ["full"],
  run: ["run"],
  image: ["imageId"],
  conditionArrivals: ["conditionBlockId", "limit", "cursor"],
  join: ["joinBlockId"],
  subflowInvocations: ["placementBlockId", "limit", "cursor"],
} as const satisfies Record<string, readonly string[]>;

const EVIDENCE_READS: Partial<
  Record<
    keyof typeof READ_FIELDS,
    (
      store: RunStore,
      publicId: string,
      fields: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<RuntimeReply, unknown>
  >
> = { conditionArrivals: readConditionArrivals, join: readJoin };

const ARGUMENT_CHECKS: Partial<
  Record<
    keyof typeof READ_FIELDS,
    (
      fields: Readonly<Record<string, unknown>>,
    ) => "IMAGE_ID_REQUIRED" | "INVALID_ARGUMENT" | undefined
  >
> = {
  block: (fields) =>
    "full" in fields && typeof fields.full !== "boolean" ? "INVALID_ARGUMENT" : undefined,
  image: (fields) => {
    if (!("imageId" in fields)) return "IMAGE_ID_REQUIRED";
    return typeof fields.imageId === "string" && fields.imageId ? undefined : "INVALID_ARGUMENT";
  },
};

/** Block, Run, image and Condition evidence reads addressed by the Block id from the worker's
 * message; a Condition evidence read names a Condition of that Block's Run. */
export function openBlockTools(
  store: RunStore,
  getRun: (
    id: string,
    focusInvocationId?: string,
  ) => Effect.Effect<{ ok: true; value: RunDetail } | { ok: false }, unknown>,
  images: RunImages,
) {
  return (kind: keyof typeof READ_FIELDS, input: unknown): Effect.Effect<RuntimeReply, unknown> =>
    Effect.gen(function* () {
      const publicId = blockIdArgument(input, READ_FIELDS[kind]);
      if (typeof publicId !== "string") return reportDiagnostic(publicId);
      const fields = (input as { arguments: Record<string, unknown> }).arguments;
      const evidence = EVIDENCE_READS[kind];
      if (evidence) return yield* evidence(store, publicId, fields);
      const invalid = ARGUMENT_CHECKS[kind]?.(fields);
      if (invalid) return reportDiagnostic({ code: invalid });
      const block = yield* store.locateBlock(publicId);
      if (!block) return reportDiagnostic({ code: "UNKNOWN_BLOCK" });
      if (kind === "subflowInvocations")
        return yield* readSubflowInvocations(store, block.run_id, fields);
      if (kind === "image")
        return yield* readImage(store, images, block.run_id, fields.imageId as string);
      const detail = yield* getRun(
        block.run_id,
        kind === "block" ? (block.invocation_id ?? undefined) : undefined,
      );
      if (!detail.ok) return { code: "RUNTIME_UNAVAILABLE" };
      if (kind === "run") return checkedRunView(detail.value, fields);
      return yield* readBlockView(store, detail.value, block);
    }).pipe(Effect.catchCause(() => Effect.succeed<RuntimeReply>({ code: "RUNTIME_UNAVAILABLE" })));
}

function checkedRunView(detail: RunDetail, fields: Readonly<Record<string, unknown>>) {
  if (!("run" in fields)) return runView(detail);
  if (typeof fields.run !== "string" || !fields.run.trim())
    return reportDiagnostic({ code: "INVALID_RUN_REFERENCE" });
  const reference = referenceOf(fields.run);
  const matches =
    "id" in reference ? reference.id === detail.id : reference.number === detail.number;
  return matches ? runView(detail) : reportDiagnostic({ code: "RUN_REFERENCE_MISMATCH" });
}

function readSubflowInvocations(
  store: RunStore,
  runId: string,
  fields: Readonly<Record<string, unknown>>,
) {
  return Effect.gen(function* (): Effect.fn.Return<RuntimeReply, unknown> {
    const { placementBlockId, limit, cursor } = fields;
    if (typeof placementBlockId !== "string" || ("cursor" in fields && typeof cursor !== "string"))
      return reportDiagnostic({ code: "INVALID_ARGUMENT" });
    const size =
      "limit" in fields && typeof limit !== "number" ? Number.NaN : (limit as number | undefined);
    const page = yield* store.listSubflowInvocations(
      runId,
      placementBlockId,
      size,
      cursor as string | undefined,
    );
    if (page.ok) return { code: "SUBFLOW_INVOCATIONS", ...page.value };
    return reportDiagnostic({
      code:
        page.error.code === "not_found"
          ? "UNKNOWN_SUBFLOW"
          : page.error.issues[0]?.path === "limit"
            ? "INVALID_SUBFLOW_LIMIT"
            : "INVALID_SUBFLOW_CURSOR",
    });
  });
}

function readBlockView(store: RunStore, detail: RunDetail, block: BlockRow) {
  return Effect.gen(function* () {
    const manifest = yield* store.blockImages(block.run_id);
    const definitions = yield* store.definitionsAtBlock(detail, block.block_id);
    const cause = visitCause(detail, block.block_id);
    const returned = /^subflow:([^/]+)/.exec(cause)?.[1];
    const routed = routedArrival(cause)
      ? yield* store.routedMessage(block.run_id, block.block_id, cause)
      : returned
        ? yield* store.subflowReturnMessage(block.run_id, returned)
        : null;
    const invocation = block.invocation_id
      ? yield* store.invocationInput(block.invocation_id)
      : undefined;
    return blockView(
      detail,
      definitions,
      block.block_id,
      manifest.map(imageIdentity),
      routed,
      invocation,
    );
  });
}

function readImage(store: RunStore, images: RunImages, runId: string, imageId: string) {
  return Effect.gen(function* () {
    const row = yield* store.blockImage(runId, imageId);
    if (!row) return reportDiagnostic({ code: "UNKNOWN_IMAGE" });
    const image = imageIdentity(row);
    return yield* Effect.suspend(() => images.storedBytes(row.sha256)).pipe(
      Effect.map((bytes): RuntimeReply =>
        bytes.kind === "ok"
          ? { code: "IMAGE", image, data: bytes.data }
          : reportDiagnostic({ code: "IMAGE_UNAVAILABLE", image }),
      ),
      Effect.catchCause(() =>
        Effect.succeed(reportDiagnostic({ code: "IMAGE_READ_FAILED", image })),
      ),
    );
  });
}

/** One page of Condition evidence for a Condition of the Block's Run: the page the HTTP read
 * answers, or the reason it was refused. */
function readConditionArrivals(
  store: RunStore,
  publicId: string,
  fields: Readonly<Record<string, unknown>>,
) {
  return Effect.gen(function* () {
    if (!("conditionBlockId" in fields))
      return reportDiagnostic({ code: "CONDITION_BLOCK_ID_REQUIRED" });
    const { conditionBlockId, limit, cursor } = fields;
    if (typeof conditionBlockId !== "string" || ("cursor" in fields && typeof cursor !== "string"))
      return reportDiagnostic({ code: "INVALID_ARGUMENT" });
    const block = yield* store.locateBlock(publicId);
    if (!block) return reportDiagnostic({ code: "UNKNOWN_BLOCK" });
    const pageSize = !("limit" in fields)
      ? undefined
      : typeof limit === "number"
        ? limit
        : Number.NaN;
    return conditionArrivalsReply(
      yield* store.listConditionArrivals(
        block.run_id,
        conditionBlockId,
        pageSize,
        cursor as string | undefined,
      ),
    );
  });
}

function readJoin(store: RunStore, publicId: string, fields: Readonly<Record<string, unknown>>) {
  return Effect.gen(function* () {
    if (!("joinBlockId" in fields)) return reportDiagnostic({ code: "JOIN_BLOCK_ID_REQUIRED" });
    if (typeof fields.joinBlockId !== "string")
      return reportDiagnostic({ code: "INVALID_ARGUMENT" });
    const block = yield* store.locateBlock(publicId);
    if (!block) return reportDiagnostic({ code: "UNKNOWN_BLOCK" });
    const detail = yield* store.getRunJoin(block.run_id, fields.joinBlockId);
    return detail.ok
      ? ({ code: "JOIN", join: detail.value } satisfies RuntimeReply)
      : reportDiagnostic({ code: "UNKNOWN_JOIN" });
  });
}

function conditionArrivalsReply(page: Result<ConditionArrivalPage>): RuntimeReply {
  if (page.ok) return { code: "CONDITION_ARRIVALS", ...page.value };
  if (page.error.code === "not_found") return reportDiagnostic({ code: "UNKNOWN_CONDITION" });
  return reportDiagnostic({
    code: page.error.issues[0]?.path === "limit" ? "INVALID_LIMIT" : "INVALID_CURSOR",
  });
}

/** The cause of the Block's current visit; empty before its first. */
function visitCause(detail: RunDetail, blockId: string) {
  return (
    detail.activations.filter((activation) => activation.blockId === blockId).at(-1)?.cause ?? ""
  );
}

const routedArrival = (cause: string) => /^(human|wait|join|condition|pass):/.test(cause);

function blockNavigationContext(
  detail: RunDetail,
  block: RunDetail["blocks"][number],
  invocationNumber: number | undefined,
) {
  return {
    runId: detail.id,
    blockId: block.blockId,
    blockName: block.name,
    invocationId: block.invocationId ?? null,
    ...(invocationNumber !== undefined && { invocationNumber }),
  };
}

function blockView(
  detail: RunDetail,
  definitions: ExecutionDefinitions,
  blockId: string,
  images: NonNullable<RuntimeReply["inputs"]>["images"],
  routed: string | null,
  invocation?: { input: string; state: string; number: number },
): RuntimeReply {
  const block = detail.blocks.find((entry) => entry.blockId === blockId);
  const graphBlock = definitions.flow.graph.blocks.find((entry) => entry.id === blockId);
  if (!block || !graphBlock) return reportDiagnostic({ code: "UNKNOWN_BLOCK" });
  const visits = detail.activations.filter((activation) => activation.blockId === blockId);
  const current = visits[visits.length - 1];
  const cause = current?.cause ?? "";
  // A Continuation's worker answers its prompt and finishes without naming an exit.
  const continuation = graphBlock.kind === "continuation";
  // A later visit can re-read the Revisit instruction its message carried, e.g. after compaction.
  const revisitInstruction =
    graphBlock.kind === "agent" && visits.length > 1 ? graphBlock.revisitInstruction : "";
  const inputsInThread = threadHoldsInputs(detail, block, graphBlock, visits);
  const exits = exitsWithEndings(graphBlock, definitions.flow.graph, definitions.agents);
  const continuationActivationId = continuation ? current?.id : undefined;
  return {
    code: "BLOCK",
    ...blockNavigationContext(detail, block, invocation?.number),
    state: block.state,
    visit: visits.length,
    reason: continuation ? "continuation" : visitReason(cause),
    ...(continuation ? { prompt: graphBlock.prompt } : {}),
    ...(revisitInstruction ? { revisitInstruction, revisitRule: REVISIT_RULE } : {}),
    ...(inputsInThread ? { inputsInThread } : {}),
    exits: continuation ? [] : exits.map(workerExit),
    ...(continuation
      ? { output: { messageRequired: exits[0]!.messageRequired, endings: exits[0]!.endings } }
      : {}),
    inputs: {
      input: invocation?.input ?? detail.input,
      images,
      results: incomingResults(detail, cause, continuationActivationId),
      feedback: routed,
    },
    allowedTransitions: blockTransitions(detail.gateOpen, Boolean(current), invocation),
  };
}

function threadHoldsInputs(
  detail: RunDetail,
  block: RunDetail["blocks"][number],
  graphBlock: FlowBlock,
  visits: RunDetail["activations"],
) {
  const current = visits.at(-1);
  if (!current) return false;
  return (
    block.workingMessage !== null ||
    detail.reports.some((report) => report.activationId === current.id) ||
    (graphBlock.kind === "agent" && visits.length > 1 && graphBlock.revisitContext !== "fresh")
  );
}

function blockTransitions(gateOpen: boolean, hasVisit: boolean, invocation?: { state: string }) {
  return hasVisit && gateOpen && (!invocation || invocation.state === "active")
    ? OPEN_TRANSITIONS
    : [];
}

function workerExit(exit: ExitWithEndings) {
  return {
    id: exit.id,
    name: exit.name,
    description: exit.description,
    messageRequired: exit.messageRequired,
    endings: exit.endings,
  };
}

/** Why an Agent visit started, from the cause of its activation. */
function visitReason(cause: string) {
  if (cause.startsWith("start:")) return "first";
  if (cause.startsWith("human:")) return "Human answer";
  if (cause.startsWith("wait:")) return "Wait";
  if (cause.startsWith("join:")) return "Join";
  if (cause.startsWith("condition:")) return "Condition";
  return "feedback";
}

/** One arrival activates one visit; graph neighbors and later reports are not its inputs. */
function incomingResults(detail: RunDetail, cause: string, continuationActivationId?: string) {
  const reportId = /^report:([^/]+)/.exec(cause)?.[1];
  const report = detail.reports.find((entry) => entry.id === reportId);
  if (!report) return [];
  const block = detail.blocks.find((entry) => entry.blockId === report.blockId);
  const source = [detail.definitions.flow, ...(detail.definitions.subflows ?? [])]
    .flatMap((flow) => flow.graph.blocks)
    .find((entry) => entry.id === (block?.templateBlockId ?? report.blockId));
  return [
    {
      reportId: report.id,
      blockId: report.blockId,
      blockName: block?.name ?? report.blockId,
      exitName:
        (source &&
          effectiveExits(source, detail.definitions.agents).find(
            (exit) => exit.id === report.exitId,
          )?.name) ||
        report.exitId ||
        "",
      message: sameThreadReport(detail, report, continuationActivationId)
        ? null
        : (report.resultMessage ?? null),
      threadLink: block?.link ?? null,
    },
  ];
}

function preview(text: string, cap: number) {
  const value = capped(text, cap);
  return value.truncated ? value : value.text;
}

const previewOrNull = (text: string | null, cap: number) =>
  text === null ? null : preview(text, cap);

function sameThreadReport(
  detail: RunDetail,
  report: RunDetail["reports"][number],
  continuationActivationId: string | undefined,
) {
  if (!continuationActivationId || !report.activationId) return false;
  const prompt = detail.continuationVisits.find(
    (visit) => visit.kind === "prompt" && visit.activationId === continuationActivationId,
  );
  const delivery = detail.intents.find((intent) => intent.id === prompt?.incomingIntentId);
  return (
    delivery?.reportId === report.id &&
    delivery.origin?.activationId === report.activationId &&
    delivery.origin.threadId === delivery.reference?.threadId
  );
}

function runView(detail: RunDetail): RuntimeReply {
  const blocksById = new Map(detail.blocks.map((block) => [block.blockId, block]));
  const latestReports = new Map(
    detail.reports.map((report) => [report.blockId, report.resultMessage]),
  );
  const subflows = detail.subflows?.map((placement) => {
    const invocation = placement.defaultInvocation;
    return {
      placementBlockId: placement.blockId,
      name: blocksById.get(placement.blockId)!.name,
      ...(placement.parentInvocationId && { parentInvocationId: placement.parentInvocationId }),
      total: placement.total,
      queued: placement.queued,
      defaultInvocation: invocation && {
        id: invocation.id,
        number: invocation.number,
        state: invocation.state,
        ...(invocation.ending && { endingName: invocation.ending.endingName }),
      },
    };
  });
  return {
    code: "RUN",
    id: detail.id,
    number: detail.number,
    title: detail.title,
    input: preview(detail.input, RUN_TEXT_CAPS.input),
    state: detail.lifecycle,
    startedAt: detail.startedAt,
    conditions: detail.conditions,
    joins: detail.joins,
    ...(subflows?.length ? { subflows } : {}),
    result: detail.result && {
      ...detail.result,
      output: previewOrNull(detail.result.output, RUN_TEXT_CAPS.runOutput),
    },
    blocks: detail.blocks.map((block) => ({
      blockId: block.blockId,
      name: block.name,
      state: block.state,
      result: previewOrNull(latestReports.get(block.blockId) ?? null, RUN_TEXT_CAPS.blockResult),
    })),
  };
}
