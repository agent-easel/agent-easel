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
import {
  authoringTools,
  callAuthoringTool,
  textResult,
  type AuthoringOperations,
} from "./authoring-tools.ts";
import {
  callDefinitionTransferTool,
  definitionTransferTools,
  type DefinitionTransferOperations,
} from "./definition-transfer-tools.ts";
import { MCP_ARGUMENTS_LIMIT_BYTES } from "./http-support.ts";
import { mcpArgumentsFit } from "./mcp-argument-limits.ts";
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

const blockIdProperty = {
  type: "string",
  description:
    "Your Block id from the Factory Block id line of this thread's Factory message. Only the Block's own worker passes it; subagents do not call Factory tools.",
} as const;

const tools: Tool[] = [
  {
    name: "factory_update_block",
    description:
      "Report your Block's current state. working requires a nonempty progress or waiting message and no exit. finished requires an exact exit name or ID (omit for a prompted Continuation) and a result message when required by the exit or Continuation output. Finish only when all work is complete. A later finished report replaces the result. After hand-off the same exit only updates the result, while a different exit also starts its next Blocks. Identical reports return the same acknowledgement (code, reportId, acceptedAt, state, allowedTransitions, next).",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        to: { type: "string", enum: ["working", "finished"] },
        exit: {
          type: "string",
          description:
            "finished only: exact exit name or ID from the exits factory_get_block lists.",
        },
        message: {
          type: "string",
          description:
            "working: what you are doing or waiting on. finished: the result for the next Block.",
        },
      },
      required: ["blockId", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_block",
    description:
      "Visit state, reason, inputs, exits, allowed reports. Reports use inputs.results with inputs.feedback null. Confirmed same-thread report Continuations keep provenance with a null message. Other feedback: inputs.feedback. Prompted Continuations: output, no exits. Ending output (none/optional/required) governs Run result; required implies messageRequired. Map [Image N: name] by inputs.images.ordinal; fetch via factory_get_run_image. Revisits: revisitInstruction/revisitRule.",
    inputSchema: {
      type: "object",
      properties: { blockId: blockIdProperty },
      required: ["blockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_run_image",
    description:
      "Fetch one original Run prompt image as image content. Use a relevant imageId from inputs.images. Read-only and safe to repeat.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        imageId: {
          type: "string",
          description: "An imageId from factory_get_block inputs.images.",
        },
      },
      required: ["blockId", "imageId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_run",
    description:
      "Run with latest Block results, Condition and Join summaries. result is null until an ending, output null for outputless endings. Unicode code point limits: 2,000 for input, 1,500 per Block result and 3,000 for result.output. String, null or {text, truncated: true, length (original)}. Optional subflows: {placementBlockId, name, parentInvocationId (nested), total, queued, defaultInvocation {id, number, state, endingName?} or null}. Use placementBlockId for history.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        run: {
          type: "string",
          description:
            "Optional check that the Run id or number as EASEL-12 names your Block’s own Run.",
        },
      },
      required: ["blockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_condition_arrivals",
    description:
      "Read one page of numbered Condition arrivals in your Block's Run, oldest first. Entries include acceptance time, source Block and Worker, matched rule {id, name} (null for Otherwise), selected output and recipients {blockId, targetEndingId (null for ordinary Blocks), current disposition (pending, acknowledged or cancelled)}. Unwired outputs have no recipients. Selection alone does not confirm delivery. nextCursor keeps the first page's high-water mark. Omit cursor for newer arrivals. Read-only and safe to repeat.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        conditionBlockId: {
          type: "string",
          description: "The Condition's blockId from the conditions factory_get_run lists.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: CONDITION_ARRIVAL_PAGE_MAX,
          description: `Arrivals per page, 1 to ${CONDITION_ARRIVAL_PAGE_MAX}; ${CONDITION_ARRIVAL_PAGE_DEFAULT} when omitted.`,
        },
        cursor: {
          type: "string",
          description:
            "The nextCursor of the previous page for this Condition; omit it for a first page.",
        },
      },
      required: ["blockId", "conditionBlockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_join",
    description:
      "Read your Run's Join for its collecting round, ordered source names with oldest waiting arrival {exitId, exitName, arrivedAt} (null if pending), later queue count and oldest queued arrival, and latest {round, outcome (forwarded or cancelled), at}. Combined messages reach recipients as feedback and are omitted here. Read-only and safe to repeat.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        joinBlockId: {
          type: "string",
          description: "The Join's blockId from the joins factory_get_run lists.",
        },
      },
      required: ["blockId", "joinBlockId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_subflow_invocations",
    description:
      "Read a Subflow placement's invocation history in your Run, newest first. Get its Block id from factory_get_run or an invocation's inner Blocks. A cursor keeps that placement and the first page's high-water mark.",
    inputSchema: {
      type: "object",
      properties: {
        blockId: blockIdProperty,
        placementBlockId: { type: "string" },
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
      "Only the title thread submits its titleGenerationId, with no Block id. Factory trims the title and accepts one nonempty line of up to 120 Unicode code points without control characters or truncation. Retry a rejection while pending. The first accepted title is final. Repeating it returns the same acknowledgement.",
    inputSchema: {
      type: "object",
      properties: {
        titleGenerationId: {
          type: "string",
          description: "The titleGenerationId stated in this thread's Factory title message.",
        },
        title: { type: "string", description: "The Run title." },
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
      server.setRequestHandler("tools/call", async (request) => {
        const { name, arguments: args } = request.params;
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
      });
      return server;
    },
    // A Flow save carries a whole graph, as Studio's Flow document body does.
    { maxRequestBodySize: Math.max(MCP_ARGUMENTS_LIMIT_BYTES, STAGE_REQUEST_LIMIT_BYTES) },
  );
  return (request) => handler.fetch(request);
}
