import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import type { FactoryOperations } from "@agent-easel/contracts";
import { answerDefinitionCall } from "./authoring-tools.ts";
import { toolArguments } from "./tool-replies.ts";

export type RunTitleSettingOperations = Pick<
  FactoryOperations,
  "getRunTitleSetting" | "updateRunTitleSetting"
>;

const modelSchema = {
  type: ["object", "null"],
  description:
    "{providerInstanceId, modelId, modelOptions: [{id, value}]} from factory_get_agent_capabilities, with reporting.supported. Null keeps the choice in direct mode or clears it when disabling t3.",
};

export const runTitleSettingTools: Tool[] = [
  {
    name: "factory_get_run_title_setting",
    description: "Automatic Run title mode, models and latest diagnostic.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "factory_update_run_title_setting",
    description: "Only on user request, for future Runs.",
    inputSchema: {
      type: "object",
      properties: {
        enabled: { type: "boolean" },
        mode: {
          type: "string",
          enum: ["t3", "direct"],
          description: "Default t3. direct: the Chat control Language model.",
        },
        model: modelSchema,
      },
      required: ["enabled", "model"],
      additionalProperties: false,
    },
  },
];

const updateSteps: Partial<Record<string, string>> = {
  language_model_required:
    "Complete the provider, base URL and model in Settings → Language model first.",
  validation:
    "The setting is unchanged. Explain the issues to the user and choose another provider instance, model or options from factory_get_agent_capabilities; do not retry the same choice.",
  capabilities_unavailable:
    "The setting is unchanged because AgentEasel could not read T3 Code's catalog, so the choice was not judged. Tell the user, and call this tool again with the same arguments once T3 Code is reachable.",
};

export async function callRunTitleSettingTool(
  factory: RunTitleSettingOperations,
  name: string,
  args: unknown,
): Promise<CallToolResult | undefined> {
  if (name === "factory_get_run_title_setting")
    return answerDefinitionCall({}, () => factory.getRunTitleSetting());
  if (name === "factory_update_run_title_setting")
    return answerDefinitionCall(updateSteps, () =>
      factory.updateRunTitleSetting(toolArguments(args)),
    );
  return undefined;
}
