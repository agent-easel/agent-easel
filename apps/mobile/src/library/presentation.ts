import type {
  AgentCapabilities,
  AgentDefinition,
  FlowBlock,
  FlowDraft,
  FlowGraph,
} from "@agent-easel/contracts";
import { resolveAgentModel } from "@agent-easel/domain-validation";

export type LibraryProject = { readonly id: string; readonly title: string };

export type FlowListRow = {
  readonly id: string;
  readonly name: string;
  readonly meta: string;
  readonly runs: string;
};

export type AgentListRow = {
  readonly id: string;
  readonly name: string;
  readonly meta: string;
};

export type DetailRow = { readonly id: string; readonly title: string };

type AgentDetailSections = {
  readonly execution: readonly { readonly label: string; readonly value: string }[];
  readonly exits: readonly DetailRow[];
};

const BLOCK_KIND_LABEL: Record<FlowBlock["kind"], string> = {
  agent: "Agent",
  human: "Human",
  wait: "Wait",
  continuation: "Continuation",
  condition: "Condition",
  subflow: "Subflow",
  join: "Join",
  notification: "Notification",
};

function blockCountLabel(count: number) {
  return `${String(count)} ${count === 1 ? "block" : "blocks"}`;
}

function hasBranches(graph: FlowGraph) {
  if (graph.flowInput.targetBlockIds.length > 1) return true;
  const exits = new Map<string, Set<string>>();
  for (const connection of graph.connections) {
    const known = exits.get(connection.sourceBlockId) ?? new Set<string>();
    known.add(connection.exitId);
    exits.set(connection.sourceBlockId, known);
  }
  for (const ids of exits.values()) if (ids.size > 1) return true;
  return false;
}

function hasCycle(graph: FlowGraph) {
  const outgoing = new Map<string, string[]>();
  for (const id of graph.flowInput.targetBlockIds) {
    outgoing.set("flow-input", [...(outgoing.get("flow-input") ?? []), id]);
  }
  for (const connection of graph.connections) {
    const target = connection.targetEndingId ? undefined : connection.targetBlockId;
    if (!target) continue;
    outgoing.set(connection.sourceBlockId, [
      ...(outgoing.get(connection.sourceBlockId) ?? []),
      target,
    ]);
  }
  const visiting = new Set<string>();
  const seen = new Set<string>();
  const walk = (node: string): boolean => {
    if (visiting.has(node)) return true;
    if (seen.has(node)) return false;
    visiting.add(node);
    for (const next of outgoing.get(node) ?? []) if (walk(next)) return true;
    visiting.delete(node);
    seen.add(node);
    return false;
  };
  for (const block of graph.blocks) if (walk(block.id)) return true;
  return walk("flow-input");
}

export function flowStructureMeta(graph: FlowGraph): string {
  const count = blockCountLabel(graph.blocks.length);
  const subflow = graph.blocks.some((block) => block.kind === "subflow");
  const hints: string[] = [];
  if (hasBranches(graph)) hints.push("branches");
  if (hasCycle(graph)) hints.push("loop");
  if (graph.blocks.some((block) => block.kind === "join")) hints.push("Join");
  if (subflow) return ["Subflow", count, ...hints].join(" · ");
  return [count, ...hints].join(" · ");
}

export function runCountLabel(count: number): string {
  return `${String(count)} ${count === 1 ? "run" : "runs"}`;
}

export function flowListRow(flow: FlowDraft, runCount: number): FlowListRow {
  return {
    id: flow.id,
    name: flow.name,
    meta: flowStructureMeta(flow.graph),
    runs: runCountLabel(runCount),
  };
}

export function owningProjectLabel(
  projectId: string | null,
  projects: readonly LibraryProject[],
  _selectedProjectId: string | null,
): "Mine" | "Global" | "built-in" {
  if (projectId === null) return "Global";
  return projects.some((project) => project.id === projectId) ? "Mine" : "built-in";
}

function agentRuntimeLabel(agent: AgentDefinition, capabilities: AgentCapabilities | null): string {
  const execution = agent.execution;
  if (!execution) return "Needs a model";
  if (!execution.environmentId || !execution.providerInstanceId || !execution.modelId)
    return "Needs a model";
  if (capabilities?.state !== "ready") return "Worker details unavailable";
  const { provider, model } = resolveAgentModel(execution, capabilities);
  const environment = capabilities.environments.find(
    (item) => item.environmentId === execution.environmentId,
  );
  if (!model || !environment) return "Needs a model";
  return [provider?.displayName ?? "Unknown provider", model.label ?? model.id]
    .filter(Boolean)
    .join(" · ");
}

export function agentListRow(
  agent: AgentDefinition,
  capabilities: AgentCapabilities | null,
  projects: readonly LibraryProject[],
  selectedProjectId: string | null,
): AgentListRow {
  return {
    id: agent.id,
    name: agent.name,
    meta: [
      agentRuntimeLabel(agent, capabilities),
      owningProjectLabel(agent.projectId, projects, selectedProjectId),
    ].join(" · "),
  };
}

export function flowDetailBlocks(graph: FlowGraph): readonly DetailRow[] {
  return graph.blocks.map((block) => ({
    id: block.id,
    title: `${BLOCK_KIND_LABEL[block.kind]} · ${block.name}`,
  }));
}

export function agentDetailSections(
  agent: AgentDefinition,
  capabilities: AgentCapabilities | null,
): AgentDetailSections {
  const exits = agent.exits.map((exit) => ({ id: exit.id, title: exit.name }));
  const execution = agent.execution;
  if (!execution) return { execution: [{ label: "Worker", value: "Needs a model" }], exits };
  if (capabilities?.state !== "ready")
    return {
      execution: [{ label: "Worker", value: "Worker details unavailable" }],
      exits,
    };
  const { provider, model } = resolveAgentModel(execution, capabilities);
  const environment = capabilities.environments.find(
    (item) => item.environmentId === execution.environmentId,
  );
  return {
    execution: [
      { label: "Environment", value: environment?.label ?? "Unknown environment" },
      { label: "Provider", value: provider?.displayName ?? "Unknown provider" },
      { label: "Model", value: model?.label ?? model?.id ?? "Unknown model" },
    ],
    exits,
  };
}
