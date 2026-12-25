import { activityPage, activityPages, ITEM_CHARS, type ThreadRead } from "./thread-activity.ts";

const START_TOOL_NAMES = new Set([
  "mcp__factory-runtime__factory_start_run",
  "factory-runtime.factory_start_run",
]);
const MAX_ITEM_TEXT = 400_000;
const CONTINUATION_READS = MAX_ITEM_TEXT / ITEM_CHARS;

type ActivityItem = {
  itemId: string;
  sourceThreadId: string;
  visibility: string;
  type: string;
  status: string;
  text: string | null;
  textTruncated: boolean;
  nextTextOffset?: number | null;
};

const isActivityItem = (value: unknown): value is ActivityItem => {
  const item = value as Record<string, unknown> | null;
  return (
    typeof item === "object" &&
    item !== null &&
    typeof item.itemId === "string" &&
    typeof item.sourceThreadId === "string" &&
    typeof item.type === "string" &&
    (item.text === null || typeof item.text === "string") &&
    typeof item.textTruncated === "boolean"
  );
};

const advances = (offset: unknown, previous: number): offset is number =>
  typeof offset === "number" &&
  Number.isSafeInteger(offset) &&
  offset > previous &&
  offset <= MAX_ITEM_TEXT;

async function wholeText(
  read: ThreadRead,
  threadId: string,
  item: ActivityItem,
  budget: { reads: number },
) {
  let text = item.text ?? "";
  let previous = 0;
  let offset = item.textTruncated ? item.nextTextOffset : null;
  while (offset !== null && offset !== undefined) {
    if (!advances(offset, previous) || text.length > MAX_ITEM_TEXT || budget.reads <= 0)
      return null;
    budget.reads--;
    previous = offset;
    const { items } = activityPage(
      await read({
        threadId,
        view: "activity",
        itemId: item.itemId,
        textOffset: offset,
        maxCharsPerItem: ITEM_CHARS,
      }),
      threadId,
      isActivityItem,
    );
    const next = items.find((candidate) => candidate.itemId === item.itemId);
    if (!next?.text) return null;
    text += next.text;
    offset = next.textTruncated ? next.nextTextOffset : null;
  }
  return text.length > MAX_ITEM_TEXT ? null : text;
}

function startCallKey(text: string): unknown {
  try {
    const call = JSON.parse(text) as { toolName?: unknown; input?: { requestId?: unknown } };
    return typeof call.toolName === "string" && START_TOOL_NAMES.has(call.toolName)
      ? call.input?.requestId
      : undefined;
  } catch {
    return undefined;
  }
}

const NAMED_TOOL = /^[ \t\n\r]*\{[ \t\n\r]*"toolName"[ \t\n\r]*:[ \t\n\r]*"([^"\\]*)"/;
const namedTool = (text: string | null) => NAMED_TOOL.exec(text ?? "")?.[1];

const ownStartCall = (item: ActivityItem, threadId: string) =>
  item.type === "dynamic_tool" &&
  item.status === "completed" &&
  item.visibility === "local" &&
  item.sourceThreadId === threadId &&
  START_TOOL_NAMES.has(namedTool(item.text) ?? "");

export async function findStartCall(read: ThreadRead, threadId: string, requestId: string) {
  const budget = { reads: CONTINUATION_READS };
  for await (const items of activityPages(read, threadId, isActivityItem)) {
    const candidates = items.filter((candidate) => ownStartCall(candidate, threadId)).reverse();
    for (const item of candidates) {
      const text = await wholeText(read, threadId, item, budget);
      if (text !== null && startCallKey(text) === requestId) return true;
    }
  }
  return false;
}
