import { definitionLink, type Result } from "@agent-easel/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { textResult } from "./authoring-tools.ts";
import type { RunReadOperations } from "./run-read-tools.ts";

type Operations = RunReadOperations & { getServerId(): Promise<Result<string>> };
type LinkedRun = {
  id: string;
  number: number | null;
  title: string;
  project: { id: string; name: string };
};
const runTools = new Set(["factory_list_runs", "factory_read_run", "factory_get_run"]);

export function runLinkTool(tool: Tool): Tool {
  if (!runTools.has(tool.name)) return tool;
  return {
    ...tool,
    description: `${tool.description} Resolved Runs include additive link {url, label, target} metadata (on each list row, on run for factory_read_run, or at the top level for factory_get_run). Present link.label as a Markdown link to link.url, retaining EASEL-N when available. Use the returned URL unchanged; it opens this exact Run for inspection without performing an action.`,
  };
}

export async function withRunLinks(
  factory: Operations,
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
    if (value.code !== "RUN" || typeof value.id !== "string") return result;
    const found = await factory.readRunByReference({ id: value.id });
    if (!found.ok || !found.value || found.value.identity.id !== value.id) return result;
    return textResult(false, { ...value, link: link(found.value.identity) });
  } catch {
    return result;
  }
}
