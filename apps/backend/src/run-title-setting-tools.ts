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
    "factory_get_agent_capabilities reporting.supported provider and model, [] if no options. Null only when disabled.",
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
      "Local read-only installation setting and latest diagnostic. No Block id or T3 Code contact. Saved model may be unavailable.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "factory_update_run_title_setting",
    description:
      "Only on user request. Installation-wide, future automatic titles use one provider-budget thread per Run. Enable validates live reporting model, failure leaves setting unchanged. Disable keeps model unless null.",
    inputSchema: {
      type: "object",
      properties: {
        enabled: { type: "boolean", description: "Whether future Runs get a generated title." },
        model: modelSchema,
      },
      required: ["enabled", "model"],
      additionalProperties: false,
    },
  },
];

const updateSteps: Partial<Record<string, string>> = {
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
