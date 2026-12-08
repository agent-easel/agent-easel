import {
  agentOperations,
  flowOperations,
  projectOperations,
  runOperations,
  type AgentCapabilities,
  type AgentDefinition,
  type FlowDraft,
} from "@agent-easel/contracts";
import type { ServerAccess } from "../access/server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import {
  agentListRow,
  flowListRow,
  type AgentListRow,
  type FlowListRow,
  type LibraryProject,
} from "./presentation.ts";

export type LibrarySnapshot = {
  readonly flows: readonly FlowListRow[];
  readonly agents: readonly AgentListRow[];
  readonly flowDrafts: ReadonlyMap<string, FlowDraft>;
  readonly agentDefinitions: ReadonlyMap<string, AgentDefinition>;
  readonly capabilities: AgentCapabilities | null;
  readonly projects: readonly LibraryProject[];
  readonly selectedProjectId: string | null;
};

function runCountsByFlow(
  runs: readonly { readonly flowId: string }[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const run of runs) counts.set(run.flowId, (counts.get(run.flowId) ?? 0) + 1);
  return counts;
}

export async function loadLibrary(
  access: ServerAccess,
  current: () => void = () => undefined,
): Promise<LibrarySnapshot> {
  const [flows, agents, catalog, capabilities] = await Promise.all([
    callPaired(access, flowOperations.listFlows),
    callPaired(access, agentOperations.listAgents),
    callPaired(access, projectOperations.listProjects),
    callPaired(access, agentOperations.getAgentCapabilities).catch(() => null),
  ]);
  const projects: LibraryProject[] = catalog.projects.map((project) => ({
    id: project.id,
    title: project.title,
  }));
  current();
  const runs = (
    await Promise.all(
      catalog.projects.map((project) =>
        callPaired(access, runOperations.listRuns, { values: [project.id] }).catch(
          () => [] as const,
        ),
      ),
    )
  ).flat();
  const counts = runCountsByFlow(runs);
  return {
    flows: flows.map((flow) => flowListRow(flow, counts.get(flow.id) ?? 0)),
    agents: agents.map((agent) =>
      agentListRow(agent, capabilities, projects, catalog.selectedProjectId),
    ),
    flowDrafts: new Map(flows.map((flow) => [flow.id, flow])),
    agentDefinitions: new Map(agents.map((agent) => [agent.id, agent])),
    capabilities,
    projects,
    selectedProjectId: catalog.selectedProjectId,
  };
}
