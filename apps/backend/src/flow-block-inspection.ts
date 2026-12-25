import {
  flowBlockLink,
  parseDefinitionLink,
  type FlowBlock,
  type FlowDraft,
} from "@agent-easel/contracts";

const BULK_LINK_BYTES = 512 * 1024;
const JSON_BYTES_PER_UNIT = 6;
const QUERY_BYTES_PER_UNIT = 9;
const LINK_PROPERTY_BYTES = 8;

interface InspectionContext {
  readonly root: FlowDraft;
  readonly flow: Pick<FlowDraft, "id" | "graph">;
  readonly serverId: string;
  readonly path: readonly string[];
  readonly placementFlowIds: readonly string[];
  readonly names: readonly string[];
  readonly projectTitle: string | undefined;
  readonly blockId: string | undefined;
}

interface BlockInspection {
  readonly flowId: string;
  readonly placementPath: readonly string[];
  readonly blocks: readonly (FlowBlock & { readonly link?: ReturnType<typeof flowBlockLink> })[];
  readonly linkCoverage: {
    readonly budgetBytes: number | null;
    readonly bytes: number;
    readonly total: number;
    readonly returned: number;
    readonly omitted: number;
    readonly truncated: boolean;
    readonly selectedBlockId: string | null;
  };
}

function blockLink(context: InspectionContext, block: Pick<FlowBlock, "id" | "name">) {
  return flowBlockLink(
    {
      kind: "flow-block",
      id: context.root.id,
      serverId: context.serverId,
      projectId: context.root.projectId,
      blockId: block.id,
      blockFlowId: context.flow.id,
      blockName: block.name || block.id,
      placementPath: context.path,
      placementFlowIds: context.placementFlowIds,
    },
    context.root.name,
    context.names,
    context.projectTitle,
  );
}

const linkBytes = (link: ReturnType<typeof blockLink>) =>
  Buffer.byteLength(JSON.stringify(link)) + LINK_PROPERTY_BYTES;

function sharedLinkBytes(context: InspectionContext) {
  const repeated = new URLSearchParams({
    placementPath: JSON.stringify(context.path),
    placementFlowIds: JSON.stringify(context.placementFlowIds),
  }).toString();
  if (repeated.length > BULK_LINK_BYTES) return Infinity;
  return linkBytes(blockLink(context, { id: "", name: "" }));
}

function linkByteBound(sharedBytes: number, block: FlowBlock) {
  const nameUnits = Math.max((block.name || block.id).length, block.id.length, 5);
  return (
    sharedBytes +
    (JSON_BYTES_PER_UNIT + QUERY_BYTES_PER_UNIT) * block.id.length +
    (JSON_BYTES_PER_UNIT * 2 + QUERY_BYTES_PER_UNIT) * nameUnits
  );
}

function inspectionRows(context: InspectionContext) {
  if (context.blockId === undefined) return context.flow.graph.blocks;
  const found = context.flow.graph.blocks.find((block) => block.id === context.blockId);
  return found ? [found] : [];
}

export function inspectFlowBlocks(context: InspectionContext): BlockInspection {
  const selected = context.blockId !== undefined;
  const rows = inspectionRows(context);
  const sharedBytes = selected || rows.length === 0 ? 0 : sharedLinkBytes(context);
  let remaining = BULK_LINK_BYTES;
  let bytes = 0;
  let returned = 0;
  let truncated = false;
  const blocks = rows.map((block) => {
    const bound = linkByteBound(sharedBytes, block);
    if (!selected && (truncated || bound > remaining)) {
      truncated = true;
      return block;
    }
    if (!selected) remaining -= bound;
    const link = blockLink(context, block);
    if (!parseDefinitionLink(link.url)) return block;
    const size = linkBytes(link);
    if (!selected && bytes + size > BULK_LINK_BYTES) {
      truncated = true;
      return block;
    }
    bytes += size;
    returned += 1;
    return { ...block, link };
  });
  return {
    flowId: context.flow.id,
    placementPath: context.path,
    blocks,
    linkCoverage: {
      budgetBytes: selected ? null : BULK_LINK_BYTES,
      bytes,
      total: rows.length,
      returned,
      omitted: rows.length - returned,
      truncated,
      selectedBlockId: context.blockId ?? null,
    },
  };
}
