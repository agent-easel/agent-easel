import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import { SUBFLOW_EXPANDED_BLOCKS_LIMIT } from "@agent-easel/contracts";
import type {
  AgentDefinition,
  AgentExecutionSettingsStatus,
  FactoryOperations,
  FlowDraft,
  Result,
} from "@agent-easel/contracts";
import { CANVAS_COORD_MAX, CANVAS_COORD_MIN } from "@agent-easel/domain-validation";
import { agentSettingsStatus } from "./agents.ts";
import { MCP_FLOW_BLOCK_ID_LIMIT } from "./mcp-argument-limits.ts";

/** The definition operations Studio's API uses; authoring tools call nothing else. */
export type AuthoringOperations = Pick<
  FactoryOperations,
  | "getAgentCapabilities"
  | "listAgents"
  | "getAgent"
  | "createAgent"
  | "updateAgent"
  | "removeAgent"
  | "changeAgentOwner"
  | "duplicateAgent"
  | "listFlows"
  | "getFlow"
  | "listFlowFindings"
  | "validateFlow"
  | "createFlow"
  | "updateFlow"
  | "removeFlow"
  | "changeFlowOwner"
  | "previewFlowDuplicate"
  | "duplicateFlow"
>;

const noArguments: Tool["inputSchema"] = {
  type: "object",
  properties: {},
  additionalProperties: false,
};
const agentId = { type: "string", description: "From factory_list_agents." };
const flowId = { type: "string", description: "From factory_list_flows." };
const expectedRevision = {
  type: "integer",
  minimum: 1,
  description: "Last read revision. Stale saves conflict.",
};
const expectedProjectId = {
  type: ["string", "null"],
  description: "Last projectId (null global). Owner changes conflict. Saves preserve owner.",
};
const projectId = {
  type: ["string", "null"],
  description:
    "factory_list_projects id or null (global default). Flows place global or same-Project Agents.",
};
/** The arguments of a Change owner tool for the definition `key` names. */
const changeOwnerSchema = (key: "agentId" | "flowId"): Tool["inputSchema"] => ({
  type: "object",
  properties: {
    [key]: key === "agentId" ? agentId : flowId,
    expectedProjectId: {
      type: ["string", "null"],
      description: "Last projectId (null global). Owner changes conflict.",
    },
    projectId: {
      type: ["string", "null"],
      description: "Available factory_list_projects id or null (global).",
    },
  },
  required: [key, "expectedProjectId", "projectId"],
  additionalProperties: false,
});
const duplicateTarget = {
  type: ["string", "null"],
  description:
    "Available Project id or null (global). Defaults to source owner, which must be available.",
};
const listFilter = (kind: "Agents" | "Flows", compactByDefault = false): Tool["inputSchema"] => ({
  type: "object",
  properties: {
    projectId: {
      type: "string",
      description: `Global and Project ${kind} only. Omit for all.`,
    },
    compact: {
      type: "boolean",
      description: `Summaries only (default ${compactByDefault}).`,
    },
  },
  additionalProperties: false,
});
const exit = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    description: { type: "string" },
    messageRequired: { type: "boolean" },
  },
  required: ["id", "name", "description", "messageRequired"],
};
const executionProperties = {
  environmentId: { type: "string" },
  providerInstanceId: { type: "string" },
  modelId: { type: "string" },
  modelOptions: {
    type: "array",
    items: {
      type: "object",
      properties: { id: { type: "string" }, value: { type: ["string", "boolean"] } },
      required: ["id", "value"],
    },
  },
};
const executionRequired = ["environmentId", "providerInstanceId", "modelId", "modelOptions"];
const agentFields = {
  name: { type: "string" },
  prompt: { type: "string" },
  execution: {
    type: ["object", "null"],
    description:
      "factory_get_agent_capabilities ids (reporting.supported provider, [] for no options). Null saves without model and prevents Runs.",
    properties: executionProperties,
    required: executionRequired,
  },
  exits: { type: "array", items: exit, description: "The Agent's exits; at least one." },
  projectOverrides: {
    type: "array",
    description:
      "Global Agents with execution only. One per Project (new overrides require available Projects). Share name, prompt and exits. Save entire list ([] none), create defaults [].",
    items: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        execution: {
          type: "object",
          properties: executionProperties,
          required: executionRequired,
        },
      },
      required: ["projectId", "execution"],
    },
  },
};
const position = {
  type: "object",
  properties: {
    x: { type: "number", minimum: CANVAS_COORD_MIN, maximum: CANVAS_COORD_MAX },
    y: { type: "number", minimum: CANVAS_COORD_MIN, maximum: CANVAS_COORD_MAX },
  },
  required: ["x", "y"],
};
const flowFields = {
  name: { type: "string" },
  graph: {
    type: "object",
    description:
      'Send the whole Flow graph. A save replaces the saved graph. Each block has id, name and a kind (agent, human, wait, continuation, condition, subflow, join). Set connections with sourceBlockId, exitId and targetBlockId. To wire into an ending, use targetBlockId "finish" with targetEndingId. Set starting blocks in flowInput.targetBlockIds and declare named endings in optional finish.endings. If any position is omitted, the server arranges the graph. See the Flow graph reference in the factory-configure skill for block fields, limits, readiness rules and wiring examples.',
    properties: {
      blocks: { type: "array", items: { type: "object" } },
      connections: { type: "array", items: { type: "object" } },
      flowInput: {
        type: "object",
        properties: { position, targetBlockIds: { type: "array", items: { type: "string" } } },
        required: ["targetBlockIds"],
      },
      finish: {
        type: "object",
        properties: {
          position,
          endings: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                name: { type: "string", maxLength: 200 },
                description: { type: "string", maxLength: 4000 },
                output: { enum: ["none", "optional", "required"] },
                outputDescription: { type: "string", maxLength: 4000 },
              },
              required: ["id", "name", "description", "output", "outputDescription"],
            },
          },
        },
        required: ["endings"],
      },
    },
    required: ["blocks", "connections", "flowInput"],
  },
  workspace: {
    type: "object",
    description: "Omit to keep saved workspace or create a worktree from the default branch.",
    oneOf: [
      {
        type: "object",
        properties: { mode: { const: "checkout" } },
        required: ["mode"],
        additionalProperties: false,
      },
      {
        type: "object",
        properties: {
          mode: { const: "worktree" },
          base: {
            oneOf: [
              {
                type: "object",
                properties: { kind: { const: "default" } },
                required: ["kind"],
                additionalProperties: false,
              },
              {
                type: "object",
                properties: { kind: { const: "ref" }, ref: { type: "string", minLength: 1 } },
                required: ["kind", "ref"],
                additionalProperties: false,
              },
            ],
          },
        },
        required: ["mode", "base"],
        additionalProperties: false,
      },
    ],
  },
};

/** Confirmation and disambiguation guidance for a removal tool; the server checks none of it. */
const removalGuidance = (kind: "Agent" | "Flow", details: string) =>
  `Require explicit user confirmation unless request names id or a unique name from fresh factory_list_${kind.toLowerCase()}s. Ambiguous/inferred: ask with each name, id, ${details}, never guess. No match: report and stop. Client gate only. Absent ids succeed.`;

/** Definition authoring for any session with the Factory MCP; no Block id. */
export const authoringTools: Tool[] = [
  {
    name: "factory_get_agent_capabilities",
    description:
      "Live T3 Code environments, providers, reporting.supported, models and options for Agent execution.",
    inputSchema: noArguments,
  },
  {
    name: "factory_list_agents",
    description:
      "Agents with owner, revision and settings status. Compact skips T3 Code (id, name, projectId, revision, model or null, overrideProjectIds, updatedAt). Details: factory_get_agent.",
    inputSchema: listFilter("Agents"),
  },
  {
    name: "factory_get_agent",
    description: "Current Agent, overrides and exits. No model: execution and settingsStatus null.",
    inputSchema: {
      type: "object",
      properties: { agentId },
      required: ["agentId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_create_agent",
    description:
      "Create revision 1. Checks shape and reporting support, returns availability in settingsStatus.",
    inputSchema: {
      type: "object",
      properties: { ...agentFields, projectId },
      required: ["name", "prompt", "execution", "exits"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_save_agent",
    description: "Save next immutable Agent revision.",
    inputSchema: {
      type: "object",
      properties: { agentId, expectedRevision, expectedProjectId, ...agentFields },
      required: [
        "agentId",
        "expectedRevision",
        "expectedProjectId",
        "name",
        "prompt",
        "execution",
        "exits",
        "projectOverrides",
      ],
      additionalProperties: false,
    },
  },
  {
    name: "factory_remove_agent",
    description: `Permanently remove Agent from Studio and Start. Revisions and Runs survive. Refused if placed by current Flow. ${removalGuidance("Agent", "revision, update and placing Flows")}`,
    inputSchema: {
      type: "object",
      properties: { agentId },
      required: ["agentId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_change_agent_owner",
    description:
      "Ask user first. Change only Agent owner without revision. Refuses invalidated Flow placements.",
    inputSchema: changeOwnerSchema("agentId"),
  },
  {
    name: "factory_duplicate_agent",
    description: "Copy latest Agent to revision 1, source unchanged.",
    inputSchema: {
      type: "object",
      properties: {
        agentId,
        name: {
          type: "string",
          description: 'The copy\'s name; omitted, the source name with " copy".',
        },
        projectId: duplicateTarget,
      },
      required: ["agentId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_list_flows",
    description:
      "Default summaries include id, name, projectId, revision, workspace, ready, issueCount, updatedAt and Block ids, kinds, names and agentId or flowId. Runs require owning Project (null allows any). compact:false includes graphs and readiness. One Flow: factory_get_flow. Issues: factory_check_flow.",
    inputSchema: listFilter("Flows", true),
  },
  {
    name: "factory_get_flow",
    description:
      "Current Flow graph, workspace and readiness. Accessible placementPath adds blockInspection with bounded links (see linkCoverage). Retry omitted links with same path and exact blockId for one full link (missing: empty list). blockId without placementPath selects a root Block.",
    inputSchema: {
      type: "object",
      properties: {
        flowId,
        blockId: {
          type: "string",
          minLength: 1,
          maxLength: MCP_FLOW_BLOCK_ID_LIMIT,
          description:
            "Exact saved id only, max 2048 UTF-16 units outside flowId + placementPath 2 MB limit.",
        },
        placementPath: {
          type: "array",
          maxItems: SUBFLOW_EXPANDED_BLOCKS_LIMIT,
          items: { type: "string", minLength: 1, maxLength: 2048 },
          description:
            "Ordered Subflow Block ids ([] root). Omit both selectors for definition only.",
        },
      },
      required: ["flowId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_create_flow",
    description:
      "Atomic revision 1. Name alone creates empty Flow. Missing positions auto-arrange all.",
    inputSchema: {
      type: "object",
      properties: { ...flowFields, projectId },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_save_flow",
    description:
      "Save next immutable whole Flow and return readiness. Any missing position auto-arranges all.",
    inputSchema: {
      type: "object",
      properties: { flowId, expectedRevision, expectedProjectId, ...flowFields },
      required: ["flowId", "expectedRevision", "expectedProjectId", "name", "graph"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_change_flow_owner",
    description:
      "Ask user first. Change only Flow owner without revision. Refuses invalid placements in either direction.",
    inputSchema: changeOwnerSchema("flowId"),
  },
  {
    name: "factory_preview_flow_duplicate",
    description:
      "Read-only copy plan. Recursively copies inaccessible Flows, keeps others. Agent choices keep original or copy to target, switch only if changeable. Show user before factory_duplicate_flow.",
    inputSchema: {
      type: "object",
      properties: { flowId, projectId: duplicateTarget },
      required: ["flowId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_duplicate_flow",
    description:
      "Commit preview atomically at revision 1. Copy each planned definition once, remap references including cycles, preserve originals. Reject changed sources.",
    inputSchema: {
      type: "object",
      properties: {
        flowId,
        name: { type: "string", description: "Defaults to plan name." },
        projectId: {
          type: ["string", "null"],
          description: "Exact preview projectId (null global).",
        },
        expectedRevision: {
          type: "integer",
          minimum: 1,
          description: "The plan's revision.",
        },
        agents: {
          type: "array",
          description: "All preview Agents unchanged except chosen keep/copy.",
          items: {
            type: "object",
            properties: {
              agentId: { type: "string" },
              revision: { type: "integer" },
              projectId: { type: ["string", "null"] },
              choice: { enum: ["keep", "copy"] },
            },
            required: ["agentId", "revision", "projectId", "choice"],
          },
        },
        flows: {
          type: "array",
          description: "All preview flows unchanged. Omit or [] if none.",
          items: {
            type: "object",
            properties: {
              flowId: { type: "string" },
              revision: { type: "integer" },
              projectId: { type: ["string", "null"] },
            },
            required: ["flowId", "revision", "projectId"],
          },
        },
      },
      required: ["flowId", "projectId", "expectedRevision", "agents"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_check_flow",
    description:
      "Latest saved graph readiness with saved Agents and Flows, not live execution. Fix paths before Start. Nested findings include placements, closure identifies definitions, budgets include totals and contributors. Page via cursor (20 per code).",
    inputSchema: {
      type: "object",
      properties: {
        flowId,
        cursor: {
          type: "string",
          description: "Previous findings cursor.",
        },
      },
      required: ["flowId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_check_flow_draft",
    description:
      "Read-only factory_save_flow draft check against current owner and saved definitions, not live execution. Returns ready, issues and agentRevisions (null missing). As factory_check_flow, page via cursor with identical draft (20 per code). Save when ready.",
    inputSchema: {
      type: "object",
      properties: {
        flowId,
        expectedRevision: {
          type: "integer",
          minimum: 1,
          description: "Edited revision. Stale accepted only for check.",
        },
        expectedProjectId: {
          type: ["string", "null"],
          description: "Last projectId (null global). Owner changes conflict.",
        },
        ...flowFields,
        cursor: {
          type: "string",
          description: "Previous cursor for identical draft.",
        },
      },
      required: ["flowId", "expectedRevision", "expectedProjectId", "name", "graph"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_remove_flow",
    description: `Permanently remove Flow from Studio and Start. Revisions and Runs survive. ${removalGuidance("Flow", "revision and update")}`,
    inputSchema: {
      type: "object",
      properties: { flowId },
      required: ["flowId"],
      additionalProperties: false,
    },
  },
];

type Subject =
  | "agent"
  | "flow"
  | "flowDraft"
  | "agentRemoval"
  | "flowRemoval"
  | "agentOwner"
  | "flowOwner"
  | "duplicate";

export const fixIssuesNext = "Fix the listed issue paths and call the tool again.";
const staleOwnerNext =
  "Nothing changed. Read the definition again with factory_get_flow or factory_get_agent, confirm its current projectId with the user and call the tool again with it as expectedProjectId.";
const ownerChangeBlockedNext =
  "Nothing changed. Ask the user whether to change the definitions the issues name, or to copy into the target with factory_preview_flow_duplicate and factory_duplicate_flow or factory_duplicate_agent instead; never rewrite definitions on your own.";
const agentNotFoundNext = "Find a current Agent id with factory_list_agents.";
const flowNotFoundNext = "Find a current Flow id with factory_list_flows.";
const placementNext =
  "A Flow places only global Agents and Agents of its own owning Project. Choose Agents from factory_list_agents with the Flow's projectId, then call the tool again.";
const flowPlacementNext =
  "A Flow places only global Flows and Flows of its own owning Project. Choose Flows from factory_list_flows with the Flow's projectId, then call the tool again.";

/**
 * Static recovery steps, keyed by an issue code, which wins, or by the error code; replies never
 * echo the call's arguments.
 */
const nextSteps: Record<Subject, Partial<Record<string, string>>> = {
  agent: {
    validation: fixIssuesNext,
    conflict:
      "Read the Agent with factory_get_agent, reapply your change and save with its revision.",
    not_found: agentNotFoundNext,
  },
  flow: {
    agent_scope_mismatch: placementNext,
    flow_scope_mismatch: flowPlacementNext,
    stale_findings_cursor:
      "Call factory_check_flow without a cursor to read the current readiness and its new cursor.",
    validation: fixIssuesNext,
    conflict:
      "Read the Flow with factory_get_flow, reapply your change and save with its revision.",
    not_found: flowNotFoundNext,
  },
  flowDraft: {
    stale_owner: staleOwnerNext,
    stale_findings_cursor:
      "Call factory_check_flow_draft without a cursor to read the draft's current readiness and its new cursor.",
    validation: fixIssuesNext,
    not_found: flowNotFoundNext,
  },
  agentRemoval: {
    validation: fixIssuesNext,
    conflict:
      "Nothing was removed. Ask the user before editing or removing the Flows that place this Agent, unless they already authorized those exact changes; never rewrite Flows on your own.",
  },
  flowRemoval: { validation: fixIssuesNext },
  agentOwner: {
    stale_owner: staleOwnerNext,
    owner_change_blocked: ownerChangeBlockedNext,
    validation: fixIssuesNext,
    not_found: agentNotFoundNext,
  },
  flowOwner: {
    stale_owner: staleOwnerNext,
    owner_change_blocked: ownerChangeBlockedNext,
    validation: fixIssuesNext,
    not_found: flowNotFoundNext,
  },
  duplicate: {
    stale_duplicate_plan:
      "Nothing was created. Preview the Duplicate again with factory_preview_flow_duplicate, review the new plan with the user and commit it.",
    duplicate_choice_not_allowed:
      "Nothing was created. Keep the plan's choice for every Agent whose changeable is false, then call the tool again.",
    validation: fixIssuesNext,
    not_found: "Find a current id with factory_list_flows or factory_list_agents.",
  },
};
const unavailableNext = "Recheck the AgentEasel backend, then call the tool again.";

type Call = (args: Record<string, unknown>) => Promise<Result<unknown>>;

/** Splits a required id argument from the operation's input; a missing id is a validation issue. */
export const withId =
  (
    key: "agentId" | "flowId" | "triggerId",
    operation: (id: string, input: unknown) => Promise<Result<unknown>>,
  ) =>
  ({ [key]: id, ...input }: Record<string, unknown>): Promise<Result<unknown>> =>
    typeof id === "string" && id.length > 0
      ? operation(id, input)
      : Promise.resolve({
          ok: false,
          error: {
            code: "validation",
            message: `Include ${key}.`,
            issues: [{ code: "invalid_id", path: key, message: `Include ${key}.` }],
          },
        });

const withDraftFieldsAtTopLevel = (result: Result<unknown>): Result<unknown> =>
  result.ok
    ? result
    : {
        ok: false,
        error: {
          ...result.error,
          issues: result.error.issues.map((issue) => ({
            ...issue,
            path: issue.path.replace(/^draft\./, ""),
          })),
        },
      };

/**
 * Global definitions and those `projectId` owns, or every definition without a filter. A filter
 * that is not a string is a validation issue.
 */
const ownedBy =
  <A extends { readonly projectId: string | null }>(list: () => Promise<Result<readonly A[]>>) =>
  async ({ projectId }: Record<string, unknown>): Promise<Result<readonly A[]>> => {
    if (projectId !== undefined && typeof projectId !== "string")
      return {
        ok: false,
        error: {
          code: "validation",
          message: "projectId must be a Project id.",
          issues: [{ code: "invalid_id", path: "projectId", message: "Send a Project id." }],
        },
      };
    const listed = await list();
    if (!listed.ok || projectId === undefined) return listed;
    return {
      ok: true,
      value: listed.value.filter(
        (definition) => definition.projectId === null || definition.projectId === projectId,
      ),
    };
  };

const compacted =
  <A, S>(
    list: (input: Record<string, unknown>) => Promise<Result<readonly A[]>>,
    summarize: (definition: A) => S,
    full: (listed: Result<readonly A[]>) => Promise<Result<unknown>>,
    compactByDefault = false,
  ) =>
  async (input: Record<string, unknown>): Promise<Result<unknown>> => {
    if (input.compact !== undefined && typeof input.compact !== "boolean")
      return {
        ok: false,
        error: {
          code: "validation",
          message: "compact must be true or false.",
          issues: [{ code: "invalid_flag", path: "compact", message: "Send true or false." }],
        },
      };
    const listed = await list(input);
    if (!(input.compact ?? compactByDefault)) return full(listed);
    return listed.ok ? { ok: true, value: listed.value.map(summarize) } : listed;
  };

const compactAgent = (agent: AgentDefinition) => ({
  id: agent.id,
  name: agent.name,
  projectId: agent.projectId,
  revision: agent.revision,
  model: agent.execution && {
    environmentId: agent.execution.environmentId,
    providerInstanceId: agent.execution.providerInstanceId,
    modelId: agent.execution.modelId,
  },
  overrideProjectIds: agent.projectOverrides.map((override) => override.projectId),
  updatedAt: agent.updatedAt,
});

const compactFlow = (flow: FlowDraft) => ({
  id: flow.id,
  name: flow.name,
  projectId: flow.projectId,
  revision: flow.revision,
  workspace: flow.workspace,
  ready: flow.readiness.ready,
  issueCount:
    flow.readiness.issues.length +
    (flow.readiness.omitted ?? []).reduce((sum, entry) => sum + entry.count, 0),
  updatedAt: flow.updatedAt,
  blocks: flow.graph.blocks.map((block) => ({
    id: block.id,
    kind: block.kind,
    name: block.name,
    ...(block.kind === "agent" && block.agentId !== null ? { agentId: block.agentId } : {}),
    ...(block.kind === "subflow" && block.flowId !== null ? { flowId: block.flowId } : {}),
  })),
});

/** A removal reply names only the removed id; removing an absent or removed id succeeds too. */
export const removal = (
  key: "agentId" | "flowId" | "triggerId",
  remove: (id: string) => Promise<Result<void>>,
) =>
  withId(key, async (id) => {
    const removed = await remove(id);
    return removed.ok ? { ok: true, value: { [key]: id, removed: true } } : removed;
  });

/** An Agent in an authoring reply: its saved fields and the settings status the tool judged. */
type ReportedAgent = AgentDefinition & {
  readonly settingsStatus: AgentExecutionSettingsStatus | null;
};

/**
 * Judges settings status from a catalog loaded after the Agent operation succeeds; Agent operations
 * read SQL only. T3 being down yields an unavailable catalog.
 */
async function withSettingsStatus<A, B>(
  factory: AuthoringOperations,
  result: Result<A>,
  reply: (value: A, report: (agent: AgentDefinition) => ReportedAgent) => B,
): Promise<Result<B>> {
  if (!result.ok) return result;
  const capabilities = await factory.getAgentCapabilities();
  if (!capabilities.ok) return capabilities;
  const catalog = capabilities.value;
  const report = (agent: AgentDefinition): ReportedAgent => ({
    ...agent,
    settingsStatus: agent.execution ? agentSettingsStatus(agent.execution, catalog) : null,
  });
  return { ok: true, value: reply(result.value, report) };
}

const authoringCalls = (factory: AuthoringOperations): Record<string, [Subject, Call]> => ({
  factory_get_agent_capabilities: ["agent", () => factory.getAgentCapabilities()],
  factory_list_agents: [
    "agent",
    compacted(
      ownedBy(() => factory.listAgents()),
      compactAgent,
      (listed) => withSettingsStatus(factory, listed, (agents, report) => agents.map(report)),
    ),
  ],
  factory_get_agent: [
    "agent",
    withId("agentId", async (id) =>
      withSettingsStatus(factory, await factory.getAgent(id), (agent, report) => report(agent)),
    ),
  ],
  factory_create_agent: [
    "agent",
    async (input) =>
      withSettingsStatus(factory, await factory.createAgent(input), (agent, report) =>
        report(agent),
      ),
  ],
  factory_save_agent: [
    "agent",
    withId("agentId", async (id, input) =>
      withSettingsStatus(factory, await factory.updateAgent(id, input), (agent, report) =>
        report(agent),
      ),
    ),
  ],
  factory_remove_agent: ["agentRemoval", removal("agentId", (id) => factory.removeAgent(id))],
  factory_change_agent_owner: [
    "agentOwner",
    withId("agentId", async (id, input) =>
      withSettingsStatus(factory, await factory.changeAgentOwner(id, input), (agent, report) =>
        report(agent),
      ),
    ),
  ],
  factory_duplicate_agent: [
    "duplicate",
    withId("agentId", async (id, input) =>
      withSettingsStatus(factory, await factory.duplicateAgent(id, input), (agent, report) =>
        report(agent),
      ),
    ),
  ],
  factory_list_flows: [
    "flow",
    compacted(
      ownedBy(() => factory.listFlows()),
      compactFlow,
      async (listed) => listed,
      true,
    ),
  ],
  factory_get_flow: ["flow", withId("flowId", (id) => factory.getFlow(id))],
  factory_create_flow: ["flow", (input) => factory.createFlow(input)],
  factory_save_flow: ["flow", withId("flowId", (id, input) => factory.updateFlow(id, input))],
  factory_check_flow: [
    "flow",
    withId("flowId", async (id, input) => {
      const { cursor } = toolArguments(input);
      if (cursor !== undefined) return factory.listFlowFindings(id, { cursor: cursor as string });
      const flow = await factory.getFlow(id);
      return flow.ok ? { ok: true, value: flow.value.readiness } : flow;
    }),
  ],
  factory_check_flow_draft: [
    "flowDraft",
    withId("flowId", (id, input) => {
      const { cursor, ...draft } = toolArguments(input);
      return cursor === undefined
        ? factory.validateFlow(id, draft)
        : factory.listFlowFindings(id, { cursor, draft }).then(withDraftFieldsAtTopLevel);
    }),
  ],
  factory_remove_flow: ["flowRemoval", removal("flowId", (id) => factory.removeFlow(id))],
  factory_change_flow_owner: [
    "flowOwner",
    withId("flowId", (id, input) => factory.changeFlowOwner(id, input)),
  ],
  factory_preview_flow_duplicate: [
    "duplicate",
    withId("flowId", (id, input) => factory.previewFlowDuplicate(id, input)),
  ],
  factory_duplicate_flow: [
    "duplicate",
    withId("flowId", (id, input) => factory.duplicateFlow(id, input)),
  ],
});

/** A Factory tool result: one JSON text item, flagged as an error when the call failed. */
export const textResult = (isError: boolean, reply: unknown): CallToolResult => ({
  isError,
  content: [{ type: "text", text: JSON.stringify(reply) }],
});

export const toolArguments = (args: unknown) =>
  typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};

export async function answerDefinitionCall(
  steps: Partial<Record<string, string>>,
  call: () => Promise<Result<unknown>>,
): Promise<CallToolResult> {
  try {
    const result = await call();
    if (result.ok) return textResult(false, result.value);
    const { code, message, issues } = result.error;
    const issueNext = issues.map((issue) => steps[issue.code]).find((next) => next !== undefined);
    return textResult(true, {
      code,
      message,
      issues,
      next: issueNext ?? steps[code] ?? unavailableNext,
    });
  } catch {
    return textResult(true, {
      code: "internal",
      message: "AgentEasel could not complete this call.",
      issues: [],
      next: steps.internal ?? unavailableNext,
    });
  }
}

/** Answers an authoring tool call, or `undefined` when `name` is not an authoring tool. */
export async function callAuthoringTool(
  factory: AuthoringOperations,
  name: string,
  args: unknown,
): Promise<CallToolResult | undefined> {
  const calls = authoringCalls(factory);
  if (!Object.hasOwn(calls, name)) return undefined;
  const [subject, call] = calls[name]!;
  return answerDefinitionCall(nextSteps[subject], () => call(toolArguments(args)));
}
