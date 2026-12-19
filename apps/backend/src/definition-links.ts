import {
  definitionLink,
  SUBFLOW_EXPANDED_BLOCKS_LIMIT,
  type FlowDraft,
  type FactoryOperations,
  type FlowDuplicate,
  type ImportResult,
  type Result,
} from "@agent-easel/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { textResult, toolArguments } from "./authoring-tools.ts";
import { inspectFlowBlocks } from "./flow-block-inspection.ts";
import { MCP_FLOW_BLOCK_ID_LIMIT } from "./mcp-argument-limits.ts";

export type DefinitionLinkOperations = Pick<
  FactoryOperations,
  "listProjects" | "getAgent" | "getFlow"
> & {
  getServerId(): Promise<Result<string>>;
};

const kinds: Readonly<Record<string, "flow" | "agent">> = {
  factory_list_flows: "flow",
  factory_get_flow: "flow",
  factory_create_flow: "flow",
  factory_save_flow: "flow",
  factory_change_flow_owner: "flow",
  factory_duplicate_flow: "flow",
  factory_list_agents: "agent",
  factory_get_agent: "agent",
  factory_create_agent: "agent",
  factory_save_agent: "agent",
  factory_change_agent_owner: "agent",
  factory_duplicate_agent: "agent",
};

export function definitionLinkTool(tool: Tool): Tool {
  if (
    !kinds[tool.name] &&
    !["factory_import_definitions", "factory_export_definition"].includes(tool.name)
  )
    return tool;
  return {
    ...tool,
    description: `${tool.description} Resolved definitions include additive link {url, label, target} metadata (on each listed/imported definition, or flow for a Flow Duplicate). Show link.label as a Markdown link to link.url, retaining its readable name and Project or Global owner. Use the returned URL unchanged; it opens the current saved definition without performing an action.`,
  };
}

type Definition = { id: string; name: string; projectId: string | null };
type Kind = "flow" | "agent";

function inspectionRequest(input: unknown) {
  const { placementPath: requestedPath, blockId } = toolArguments(input);
  if (requestedPath === undefined && blockId === undefined) return null;
  if (
    blockId !== undefined &&
    (typeof blockId !== "string" ||
      blockId.trim().length === 0 ||
      blockId.length > MCP_FLOW_BLOCK_ID_LIMIT)
  )
    return null;
  const path = requestedPath === undefined ? [] : requestedPath;
  if (
    !Array.isArray(path) ||
    path.length > SUBFLOW_EXPANDED_BLOCKS_LIMIT ||
    !path.every((part) => typeof part === "string" && part.length > 0)
  )
    return null;
  return { path: path as string[], blockId };
}

async function linkContext(factory: DefinitionLinkOperations, serverId: string) {
  const projects = await factory.listProjects().catch(() => undefined);
  const titles = new Map(
    projects?.ok ? projects.value.projects.map((project) => [project.id, project.title]) : [],
  );
  const link = (kind: Kind, definition: Definition) =>
    definitionLink(
      { kind, id: definition.id, projectId: definition.projectId, serverId },
      definition.name,
      definition.projectId === null ? undefined : titles.get(definition.projectId),
    );
  return {
    linked: (kind: Kind, definition: Definition) => ({
      ...definition,
      link: link(kind, definition),
    }),
    async resolved(kind: Kind, id: string) {
      const read = kind === "flow" ? await factory.getFlow(id) : await factory.getAgent(id);
      return read.ok ? { link: link(kind, read.value) } : {};
    },
    async inspect(root: FlowDraft, input: unknown) {
      const request = inspectionRequest(input);
      if (!request) return {};
      const { path, blockId } = request;
      let flow = root;
      const names: string[] = [];
      const placementFlowIds: string[] = [];
      for (const id of path) {
        const placement = flow.graph.blocks.find((block) => block.id === id);
        if (placement?.kind !== "subflow" || placement.flowId === null) return {};
        const child = await factory.getFlow(placement.flowId);
        if (
          !child.ok ||
          (child.value.projectId !== null && child.value.projectId !== root.projectId)
        )
          return {};
        names.push(placement.name || placement.id);
        flow = child.value;
        placementFlowIds.push(flow.id);
      }
      return {
        blockInspection: inspectFlowBlocks({
          root,
          flow,
          serverId,
          path,
          placementFlowIds,
          names,
          blockId,
          projectTitle: root.projectId === null ? undefined : titles.get(root.projectId),
        }),
      };
    },
  };
}

type LinkContext = Awaited<ReturnType<typeof linkContext>>;

async function linkedImport(context: LinkContext, value: ImportResult) {
  const entries = (kind: Kind, rows: readonly { id: string; key: string }[]) =>
    Promise.all(rows.map(async (row) => ({ ...row, ...(await context.resolved(kind, row.id)) })));
  return {
    ...value,
    agents: await entries("agent", value.agents),
    ...(value.flows && { flows: await entries("flow", value.flows) }),
    ...(value.flowId && { link: (await context.resolved("flow", value.flowId)).link }),
  };
}

async function linkedReply(
  context: LinkContext,
  name: string,
  value: unknown,
  args: unknown,
): Promise<unknown> {
  if (name === "factory_export_definition") {
    const { agentId, flowId } = toolArguments(args);
    const resolved =
      typeof agentId === "string"
        ? await context.resolved("agent", agentId)
        : await context.resolved("flow", flowId as string);
    return { ...(value as object), ...resolved };
  }
  if (name === "factory_import_definitions") return linkedImport(context, value as ImportResult);
  if (name === "factory_get_flow")
    return {
      ...context.linked("flow", value as Definition),
      ...(await context.inspect(value as FlowDraft, args)),
    };
  const kind = kinds[name]!;
  if (Array.isArray(value))
    return (value as Definition[]).map((definition) => context.linked(kind, definition));
  if (name === "factory_duplicate_flow") {
    const duplicate = value as FlowDuplicate;
    const [copies, flowCopies] = await Promise.all([
      Promise.all(
        duplicate.copies.map(async (copy) => ({
          ...copy,
          ...(await context.resolved("agent", copy.agentId)),
        })),
      ),
      Promise.all(
        duplicate.flowCopies.map(async (copy) => ({
          ...copy,
          ...(await context.resolved("flow", copy.flowId)),
        })),
      ),
    ]);
    return { ...duplicate, flow: context.linked("flow", duplicate.flow), copies, flowCopies };
  }
  return context.linked(kind, value as Definition);
}

export async function withDefinitionLinks(
  factory: DefinitionLinkOperations,
  name: string,
  result: CallToolResult,
  args?: unknown,
): Promise<CallToolResult> {
  const kind = kinds[name];
  const transfer = name === "factory_import_definitions" || name === "factory_export_definition";
  if ((!kind && !transfer) || result.isError) return result;
  try {
    const first = result.content[0];
    if (first?.type !== "text") return result;
    const server = await factory.getServerId();
    if (!server.ok) return result;
    const context = await linkContext(factory, server.value);
    const reply = await linkedReply(context, name, JSON.parse(first.text), args);
    return textResult(false, reply);
  } catch {
    return result;
  }
}
