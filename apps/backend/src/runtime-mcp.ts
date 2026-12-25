import {
  createMcpHandler,
  Server,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/server";
import {
  CONDITION_ARRIVAL_PAGE_DEFAULT,
  CONDITION_ARRIVAL_PAGE_MAX,
  SUBFLOW_INVOCATION_PAGE_MAX,
} from "@agent-easel/contracts";
import { authoringTools, callAuthoringTool, type AuthoringOperations } from "./authoring-tools.ts";
import { textResult } from "./tool-replies.ts";
import {
  callDefinitionTransferTool,
  definitionTransferTools,
  type DefinitionTransferOperations,
} from "./definition-transfer-tools.ts";
import { MCP_ARGUMENTS_LIMIT_BYTES } from "./http-support.ts";
import { mcpArgumentsFit } from "./mcp-argument-limits.ts";
import { compactResult } from "./mcp-replies.ts";
import {
  callLaunchTool,
  launchTools,
  STAGE_REQUEST_LIMIT_BYTES,
  type LaunchOperations,
} from "./launch-tools.ts";
import { callRunReadTool, runReadTools } from "./run-read-tools.ts";
import { callRunActionTool, runActionTools, type RunActionOperations } from "./run-action-tools.ts";
import {
  callRunLifecycleTool,
  runLifecycleTools,
  type RunLifecycleOperations,
} from "./run-lifecycle-tools.ts";
import {
  callStartDiagnosisTool,
  startDiagnosisTools,
  type StartDiagnosisOperations,
} from "./start-diagnosis-tools.ts";
import {
  callRunTitleSettingTool,
  runTitleSettingTools,
  type RunTitleSettingOperations,
} from "./run-title-setting-tools.ts";
import { callTriggerTool, triggerTools, type TriggerToolOperations } from "./trigger-tools.ts";
import { SUCCESS_CODES, type RuntimeReply } from "./runtime-types.ts";
import {
  definitionLinkTool,
  withDefinitionLinks,
  type DefinitionLinkOperations,
} from "./definition-links.ts";
import { runLinkTool, withRunLinks, type RunLinkOperations } from "./run-links.ts";

const blockIdProperty = { type: "string", description: "Your Factory Block id." } as const;

const tools: Tool[] = [
  {
    name: "factory_update_block",
    description:
      "Report your Block's state, never from a subagent. working: a progress message, no exit. finished: only when all work is complete, with a listed exit (none for a prompted Continuation) and its required message. A later finished report replaces the result; after hand-off a different exit also starts its next Blocks. Identical repeats are safe.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        to: { type: "string", enum: ["working", "finished"] },
        exit: { type: "string", description: "Name, or id if listed." },
        message: { type: "string" },
        needsInput: {
          type: "boolean",
          description:
            "working only: this turn stops until the user acts. Ask in its final message.",
        },
      },
      required: ["blockId", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_block",
    description:
      "Your visit's state, inputs, exits and allowed reports. Block reports are in inputs.results, other feedback in inputs.feedback; a null message is already in this thread. Prompted Continuations have output, no exits. [Image N: name] is inputs.images by ordinal. Later visits and reads after a report omit what this thread holds.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        full: {
          type: "boolean",
          description: "Omit nothing, e.g. after compaction.",
        },
      },
      required: ["blockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_run_image",
    description: "Fetch one original Run prompt image.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        imageId: { type: "string", description: "From factory_get_block inputs.images." },
      },
      required: ["blockId", "imageId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_run",
    description:
      "Your Run with latest Block results and Condition, Join and Subflow summaries. Omitted fields are null, false, 0 or empty. Long text is cut to {text, truncated, length}.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        run: { type: "string", description: "Optional check: your Run's id or EASEL-N." },
      },
      required: ["blockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_condition_arrivals",
    description:
      "A Condition's arrivals in your Run, oldest first, with matched rule (null for Otherwise) and recipients. Selection does not confirm delivery. nextCursor keeps the first page's range; omit cursor for newer arrivals.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        conditionBlockId: { type: "string", description: "From factory_get_run conditions." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: CONDITION_ARRIVAL_PAGE_MAX,
          description: `Default ${CONDITION_ARRIVAL_PAGE_DEFAULT}.`,
        },
        cursor: { type: "string" },
      },
      required: ["blockId", "conditionBlockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_join",
    description:
      "Your Run's Join: collecting round, sources with their oldest waiting arrival (null if pending), queued arrivals and latest outcome, without message text.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        joinBlockId: { type: "string", description: "From factory_get_run joins." },
      },
      required: ["blockId", "joinBlockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_subflow_invocations",
    description: "A Subflow placement's invocations in your Run, newest first.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        placementBlockId: {
          type: "string",
          description: "From factory_get_run or an invocation's inner Blocks.",
        },
        limit: { type: "integer", minimum: 1, maximum: SUBFLOW_INVOCATION_PAGE_MAX },
        cursor: { type: "string" },
      },
      required: ["blockId", "placementBlockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_set_run_title",
    description:
      "Title threads only. One line, up to 120 characters. Retry a rejection while pending. The first accepted title is final.",
    inputSchema: {
      type: "object",
      properties: {
        titleGenerationId: {
          type: "string",
          description: "From the title message.",
        },
        title: { type: "string" },
      },
      required: ["titleGenerationId", "title"],
      additionalProperties: false,
    },
  },
];

const operations = {
  factory_update_block: "submit",
  factory_get_block: "block",
  factory_get_run: "run",
  factory_get_run_image: "image",
  factory_get_subflow_invocations: "subflowInvocations",
  factory_get_condition_arrivals: "conditionArrivals",
  factory_get_join: "join",
  factory_set_run_title: "title",
} as const;

/** Runtime operations behind the tools; each receives the call's arguments. */
export interface RuntimeTools {
  submit(input: unknown): Promise<RuntimeReply>;
  block(input: unknown): Promise<RuntimeReply>;
  run(input: unknown): Promise<RuntimeReply>;
  image(input: unknown): Promise<RuntimeReply>;
  subflowInvocations(input: unknown): Promise<RuntimeReply>;
  conditionArrivals(input: unknown): Promise<RuntimeReply>;
  join(input: unknown): Promise<RuntimeReply>;
  title(input: unknown): Promise<RuntimeReply>;
}

async function callTool(
  runtime: RuntimeTools,
  name: keyof typeof operations,
  args: unknown,
): Promise<CallToolResult> {
  try {
    const body = await runtime[operations[name]]({ arguments: args });
    const { data, ...reply } = body;
    const text = { type: "text" as const, text: JSON.stringify(reply) };
    if (reply.code === "IMAGE") {
      if (!data || !reply.image) throw new Error("Image reply is missing content");
      return {
        isError: false,
        content: [
          text,
          {
            type: "image",
            data: Buffer.from(data).toString("base64"),
            mimeType: reply.image.mimeType,
          },
        ],
      };
    }
    return {
      isError: !SUCCESS_CODES.includes(reply.code),
      content: [text],
    };
  } catch {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: "RUNTIME_UNAVAILABLE: no success asserted. Recheck the owning Factory backend.",
        },
      ],
    };
  }
}

/**
 * Stateless Streamable HTTP MCP server for harness reporting, Run titles, definition authoring and
 * Run Start. Reporting calls name their Block by Block id and title calls their title generation;
 * authoring and Start calls need neither. The server holds no identity: any local caller of this
 * host-local endpoint may start a Run.
 */
export function runtimeMcpHandler(
  runtime: RuntimeTools,
  definitions: AuthoringOperations &
    LaunchOperations &
    RunLinkOperations &
    RunLifecycleOperations &
    StartDiagnosisOperations &
    RunActionOperations &
    RunTitleSettingOperations &
    TriggerToolOperations &
    DefinitionTransferOperations &
    DefinitionLinkOperations,
): (request: Request) => Promise<Response> {
  const handler = createMcpHandler(
    () => {
      const server = new Server(
        { name: "factory-runtime", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );
      server.setRequestHandler("tools/list", () => ({
        tools: [
          ...tools.map(runLinkTool),
          ...authoringTools.map(definitionLinkTool),
          ...definitionTransferTools.map(definitionLinkTool),
          ...launchTools,
          ...startDiagnosisTools,
          ...runReadTools.map(runLinkTool),
          ...runLifecycleTools,
          ...runActionTools,
          ...runTitleSettingTools,
          ...triggerTools,
        ],
      }));
      const answer = async (name: string, args: unknown): Promise<CallToolResult> => {
        if (name !== "factory_stage_run_image" && !mcpArgumentsFit(name, args))
          return textResult(true, {
            code: "validation",
            message: "Send arguments up to 2 MB.",
            issues: [
              {
                code: "request_too_large",
                path: "arguments",
                message:
                  "Only image staging and bounded exact Flow Block selectors accept scoped larger calls.",
              },
            ],
            next: "Nothing was changed. Send a smaller call.",
          });
        if (Object.hasOwn(operations, name))
          return withRunLinks(
            definitions,
            name,
            await callTool(runtime, name as keyof typeof operations, args),
          );
        const authored = await callAuthoringTool(definitions, name, args);
        if (authored) return withDefinitionLinks(definitions, name, authored, args);
        const transferred = await callDefinitionTransferTool(definitions, name, args);
        if (transferred) return withDefinitionLinks(definitions, name, transferred, args);
        const runRead = await callRunReadTool(definitions, name, args);
        if (runRead) return withRunLinks(definitions, name, runRead);
        return (
          (await callLaunchTool(definitions, name, args)) ??
          (await callStartDiagnosisTool(definitions, name, args)) ??
          (await callRunLifecycleTool(definitions, name, args)) ??
          (await callRunActionTool(definitions, name, args)) ??
          (await callRunTitleSettingTool(definitions, name, args)) ??
          (await callTriggerTool(definitions, name, args)) ?? {
            isError: true,
            content: [{ type: "text", text: `Unknown tool ${name}.` }],
          }
        );
      };
      server.setRequestHandler("tools/call", async ({ params: { name, arguments: args } }) =>
        compactResult(name, await answer(name, args), args),
      );
      return server;
    },
    // A Flow save carries a whole graph, as Studio's Flow document body does.
    { maxRequestBodySize: Math.max(MCP_ARGUMENTS_LIMIT_BYTES, STAGE_REQUEST_LIMIT_BYTES) },
  );
  return (request) => handler.fetch(request);
}
