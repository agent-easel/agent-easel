import {
  definitionLink,
  type FactoryOperations,
  type Result,
  type RunDetail,
} from "@agent-easel/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { textResult } from "./authoring-tools.ts";
import { invocationScope, type RunReadOperations } from "./run-read-tools.ts";

export type RunLinkOperations = RunReadOperations &
  Pick<FactoryOperations, "getSubflowInvocation"> & { getServerId(): Promise<Result<string>> };
type LinkedRun = {
  id: string;
  number: number | null;
  title: string;
  project: { id: string; name: string };
};
const runTools = new Set([
  "factory_list_runs",
  "factory_read_run",
  "factory_get_run",
  "factory_get_block",
]);

export function runLinkTool(tool: Tool): Tool {
  if (!runTools.has(tool.name)) return tool;
  if (tool.name === "factory_get_run" || tool.name === "factory_get_block") {
    return {
      ...tool,
      description: `${tool.description} Top-level link {url, label, target}. Render link.label as a Markdown link to link.url, both unchanged, retaining EASEL-N.`,
    };
  }
  return {
    ...tool,
    description: `${tool.description} Resolved Runs and inspected Blocks include additive link {url, label, target} metadata (on each list row, on run for factory_read_run, or at the top level for factory_get_run and factory_get_block). Present link.label as a Markdown link to link.url, retaining EASEL-N when available. Use the returned URL unchanged; it opens this exact Run and, for Block inspection, its recorded Block and invocation without performing an action.`,
  };
}

function blockLink(
  serverId: string,
  run: LinkedRun,
  value: {
    blockId: string;
    blockName: string;
    invocationId: string | null;
    invocationNumber?: number;
  },
  placement: string,
) {
  return definitionLink(
    {
      kind: "run-block",
      id: run.id,
      blockId: value.blockId,
      invocationId: value.invocationId,
      projectId: run.project.id,
      serverId,
    },
    `${run.number === null ? run.id : `EASEL-${run.number}`} · ${run.title} · ${value.blockName}${value.invocationId ? ` · Invocation ${value.invocationNumber ?? value.invocationId}` : ""}${placement ? ` · ${placement}` : ""}`,
    run.project.name,
  );
}

async function blockPlacement(
  factory: RunLinkOperations,
  detail: RunDetail,
  invocationId: string | null,
) {
  if (!invocationId) return "";
  const result = await factory.getSubflowInvocation(detail.id, invocationId);
  if (!result.ok) return invocationId;
  const chain = [...result.value.ancestors, result.value.invocation];
  return invocationScope(detail, chain)
    .within.map(
      (scope) =>
        `${scope.placement ?? "Subflow"} [${scope.placementRef ?? invocationId}] · Invocation ${scope.number}`,
    )
    .join(" / ");
}

export async function withRunLinks(
  factory: RunLinkOperations,
  name: string,
  result: CallToolResult,
): Promise<CallToolResult> {
  if (!runTools.has(name) || result.isError) return result;
  try {
    const first = result.content[0];
    if (first?.type !== "text") return result;
    const server = await factory.getServerId();
    if (!server.ok) return result;
    const link = (run: LinkedRun) =>
      definitionLink(
        { kind: "run", id: run.id, projectId: run.project.id, serverId: server.value },
        `${run.number === null ? run.id : `EASEL-${run.number}`} · ${run.title}`,
        run.project.name,
      );
    const value = JSON.parse(first.text);
    if (name === "factory_list_runs")
      return textResult(false, {
        ...value,
        runs: (value.runs as LinkedRun[]).map((run) => ({ ...run, link: link(run) })),
      });
    if (name === "factory_read_run")
      return textResult(false, { ...value, run: { ...value.run, link: link(value.run) } });
    const block = name === "factory_get_block";
    const runId = block ? value.runId : value.id;
    if (value.code !== (block ? "BLOCK" : "RUN") || typeof runId !== "string") return result;
    const found = await factory.readRunByReference({ id: runId });
    if (!found.ok || !found.value || found.value.identity.id !== runId) return result;
    return textResult(false, {
      ...value,
      link: block
        ? blockLink(
            server.value,
            found.value.identity,
            value,
            await blockPlacement(factory, found.value.detail, value.invocationId),
          )
        : link(found.value.identity),
    });
  } catch {
    return result;
  }
}
