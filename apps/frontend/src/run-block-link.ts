import type {
  DefinitionLinkTarget,
  RunDetail,
  SubflowInvocationPath,
} from "@agent-easel/contracts";
import { api, ApiError } from "./api.ts";
import { invocationBlockPath } from "./run-subflows.ts";

type BlockTarget = Extract<DefinitionLinkTarget, { kind: "run-block" }>;

function recordedBlock(run: RunDetail, target: BlockTarget, evidence: SubflowInvocationPath) {
  if (evidence.invocation.id !== target.invocationId)
    throw new Error("The invocation identity doesn't match the recorded target.");
  const block = evidence.invocation.blocks.find((item) => item.blockId === target.blockId);
  if (block && block.invocationId !== target.invocationId)
    throw new Error("The Block belongs to a different invocation.");
  if (!block) {
    if (run.blocks.some((item) => item.blockId === target.blockId))
      throw new Error("The Block belongs to a different invocation.");
    return false;
  }
  const frozen = run.definitions.subflows?.find((flow) => flow.id === evidence.invocation.flowId);
  return (
    frozen?.graph.blocks.some((item) => item.id === block.templateBlockId) &&
    !!invocationBlockPath(evidence, target.blockId)
  );
}

export async function resolveRunBlockLink(
  run: RunDetail,
  target: BlockTarget,
): Promise<{ blockId: string | null; invocation?: SubflowInvocationPath }> {
  const location = await api.getRunBlockLocation(run.id, target.blockId);
  if (!location) return { blockId: null };
  if (location.blockId !== target.blockId || location.invocationId !== target.invocationId)
    throw new Error("The Block belongs to a different invocation.");
  if (target.invocationId === null) {
    const block = run.blocks.find((item) => item.blockId === target.blockId);
    if (block?.invocationId) throw new Error("The Block belongs to a different invocation.");
    return {
      blockId: run.definitions.flow.graph.blocks.some((item) => item.id === target.blockId)
        ? target.blockId
        : null,
    };
  }
  let evidence: SubflowInvocationPath;
  try {
    evidence = await api.getSubflowInvocation(run.id, target.invocationId);
  } catch (cause) {
    if (cause instanceof ApiError && cause.detail.code === "not_found") return { blockId: null };
    throw cause;
  }
  if (!recordedBlock(run, target, evidence)) return { blockId: null };
  return { blockId: target.blockId, invocation: evidence };
}
