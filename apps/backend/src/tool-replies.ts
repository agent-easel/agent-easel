import type { CallToolResult } from "@modelcontextprotocol/server";
import type { OperationError, ValidationIssue } from "@agent-easel/contracts";

export const recheckNext = "Recheck the AgentEasel backend, then call the tool again.";
export const findRunNext =
  "Use the Run id or EASEL-N number from the Start receipt, or find the Run with factory_list_runs.";

export const textResult = (isError: boolean, reply: unknown): CallToolResult => ({
  isError,
  content: [{ type: "text", text: JSON.stringify(reply) }],
});

export const toolArguments = (args: unknown) =>
  typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};

export const failed = (
  code: string,
  message: string,
  next: string,
  issues: readonly ValidationIssue[] = [],
) => textResult(true, { code, message, issues, next });

export const operationFailed = (error: OperationError, next = recheckNext) =>
  failed(error.code, error.message, next, error.issues);

export const invalidArguments = (tool: string, issues: readonly ValidationIssue[]) =>
  failed(
    "validation",
    "These arguments are invalid.",
    `Correct the listed arguments and call ${tool} again.`,
    issues,
  );

export const runNotFound = () => failed("not_found", "No Run has this reference.", findRunNext);

export async function answerToolCall(
  call: () => Promise<CallToolResult>,
  next = recheckNext,
  message = "AgentEasel could not complete this call.",
): Promise<CallToolResult> {
  try {
    return await call();
  } catch {
    return failed("internal", message, next);
  }
}
