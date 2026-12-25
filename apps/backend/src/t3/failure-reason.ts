import { activityPages, type ThreadRead } from "./thread-activity.ts";
import type { ExecutionFailureReason } from "./threads.ts";

const CONTENT_FILTER_ERROR_TEXT = /this content was flagged for possible cybersecurity risk/i;

type FailureActivityItem = {
  readonly type: string;
  readonly status?: string;
  readonly runId?: string | null;
  readonly sourceThreadId?: string;
  readonly visibility?: string;
  readonly title?: string | null;
  readonly text?: string | null;
  readonly failure?: { readonly code?: unknown } | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isFailureActivityItem = (value: unknown): value is FailureActivityItem =>
  isRecord(value) && typeof value.type === "string";

function isOwnFailedProviderError(item: FailureActivityItem, threadId: string, runId: string) {
  return (
    item.type === "error" &&
    item.status === "failed" &&
    item.runId === runId &&
    item.sourceThreadId === threadId &&
    item.visibility === "local" &&
    item.title === "Provider error"
  );
}

function classifyProviderError(item: FailureActivityItem): ExecutionFailureReason | null {
  if (isRecord(item.failure) && typeof item.failure.code === "string")
    return item.failure.code === "cyberPolicy" ? "content-filter" : null;
  if (typeof item.text === "string" && CONTENT_FILTER_ERROR_TEXT.test(item.text))
    return "content-filter";
  return null;
}

export async function readExecutionFailureReason(
  read: ThreadRead,
  threadId: string,
  runId: string,
): Promise<ExecutionFailureReason | null> {
  try {
    for await (const items of activityPages(read, threadId, isFailureActivityItem))
      if (
        items.some(
          (item) => isOwnFailedProviderError(item, threadId, runId) && classifyProviderError(item),
        )
      )
        return "content-filter";
    return null;
  } catch {
    return null;
  }
}
