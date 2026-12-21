import type { ExecutionFailureReason } from "./threads.ts";

type ThreadRead = (args: Record<string, unknown>) => Promise<unknown>;

const PAGES = 3;
const PAGE_ITEMS = 100;
const ITEM_CHARS = 20_000;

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

function activityPage(body: unknown, threadId: string) {
  if (!isRecord(body) || !isRecord(body.thread) || body.thread.threadId !== threadId) return null;
  if (!Array.isArray(body.items) || !body.items.every(isFailureActivityItem)) return null;
  return {
    items: body.items,
    earlier: typeof body.earlierPosition === "number" ? body.earlierPosition : null,
  };
}

const earlierPage = (earlier: number | null, before: number | null) =>
  earlier !== null && Number.isSafeInteger(earlier) && (before === null || earlier < before)
    ? earlier
    : null;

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
  let before: number | null = null;
  for (let page = 0; page < PAGES; page++) {
    let body: unknown;
    try {
      body = await read({
        threadId,
        view: "activity",
        limit: PAGE_ITEMS,
        maxCharsPerItem: ITEM_CHARS,
        runLimit: 1,
        ...(before === null ? {} : { beforePosition: before }),
      });
    } catch {
      return null;
    }
    const parsed = activityPage(body, threadId);
    if (!parsed) return null;
    if (
      parsed.items.some(
        (item) => isOwnFailedProviderError(item, threadId, runId) && classifyProviderError(item),
      )
    )
      return "content-filter";
    before = earlierPage(parsed.earlier, before);
    if (before === null) return null;
  }
  return null;
}
