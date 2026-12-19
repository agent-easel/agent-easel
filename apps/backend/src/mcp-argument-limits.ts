import { SUBFLOW_EXPANDED_BLOCKS_LIMIT } from "@agent-easel/contracts";
import { MCP_ARGUMENTS_LIMIT_BYTES, mcpArgumentBytes } from "./http-support.ts";

export const MCP_FLOW_BLOCK_ID_LIMIT = 2048;
const SELECTOR_JSON_BYTES = MCP_FLOW_BLOCK_ID_LIMIT * 6 + 13;
export const MCP_FLOW_BLOCK_SELECTION_ARGUMENTS_LIMIT_BYTES =
  MCP_ARGUMENTS_LIMIT_BYTES + SELECTOR_JSON_BYTES;

const selectionKeys = new Set(["flowId", "placementPath", "blockId"]);

function isPlacementPath(value: unknown) {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length <= SUBFLOW_EXPANDED_BLOCKS_LIMIT &&
      value.every((part) => typeof part === "string" && part.length > 0 && part.length <= 2048))
  );
}

function selectionBase(args: unknown) {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return null;
  const record = args as Record<string, unknown>;
  if (Object.keys(record).some((key) => !selectionKeys.has(key))) return null;
  const { blockId, ...base } = record;
  if (
    typeof record.flowId !== "string" ||
    record.flowId.length === 0 ||
    typeof blockId !== "string" ||
    blockId.trim().length === 0 ||
    blockId.length > MCP_FLOW_BLOCK_ID_LIMIT ||
    !isPlacementPath(record.placementPath)
  )
    return null;
  return base;
}

export function mcpArgumentsFit(name: string, args: unknown) {
  const bytes = mcpArgumentBytes(args);
  if (bytes <= MCP_ARGUMENTS_LIMIT_BYTES) return true;
  if (name !== "factory_get_flow" || bytes > MCP_FLOW_BLOCK_SELECTION_ARGUMENTS_LIMIT_BYTES)
    return false;
  const base = selectionBase(args);
  return base !== null && mcpArgumentBytes(base) <= MCP_ARGUMENTS_LIMIT_BYTES;
}
