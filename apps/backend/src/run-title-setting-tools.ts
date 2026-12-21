import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import type { FactoryOperations } from "@agent-easel/contracts";
import { answerDefinitionCall, toolArguments } from "./authoring-tools.ts";

export type RunTitleSettingOperations = Pick<
  FactoryOperations,
  "getRunTitleSetting" | "updateRunTitleSetting"
>;

const modelSchema = {
  type: ["object", "null"],
  description:
    "factory_get_agent_capabilities reporting.supported provider and model, [] if no options. Null retains the T3 Code choice in direct mode or clears it when disabling t3.",
  properties: {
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
  },
  required: ["providerInstanceId", "modelId", "modelOptions"],
};

export const runTitleSettingTools: Tool[] = [
  {
    name: "factory_get_run_title_setting",
    description:
      "Read local installation mode, saved model, languageModel name or null and latest diagnostic. No Block id or T3 Code contact. Saved model may be unavailable.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "factory_update_run_title_setting",
    description:
      "Only on user request. Future automatic titles use local text first, then one direct request or a T3 Code thread. Enabling validates the model. Failure leaves settings unchanged.",
    inputSchema: {
      type: "object",
      properties: {
        enabled: { type: "boolean", description: "Whether future Runs get a generated title." },
        mode: {
          type: "string",
          enum: ["t3", "direct"],
          description: "Defaults to t3. Direct uses the saved Chat control Language model.",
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
