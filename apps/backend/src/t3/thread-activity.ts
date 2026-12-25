import { T3Failure } from "./connection.ts";

export type ThreadRead = (args: Record<string, unknown>) => Promise<unknown>;

const PAGES = 3;
const PAGE_ITEMS = 100;
export const ITEM_CHARS = 20_000;

export function activityPage<Item>(
  body: unknown,
  threadId: string,
  isItem: (value: unknown) => value is Item,
) {
  const page = body as {
    thread?: { threadId?: unknown };
    items?: unknown;
    earlierPosition?: unknown;
  } | null;
  if (
    !page ||
    page.thread?.threadId !== threadId ||
    !Array.isArray(page.items) ||
    !page.items.every(isItem)
  )
    throw new T3Failure("invalid-response", "T3 Code returned an invalid thread activity page.");
  return {
    items: page.items,
    earlier: typeof page.earlierPosition === "number" ? page.earlierPosition : null,
  };
}

export async function* activityPages<Item>(
  read: ThreadRead,
  threadId: string,
  isItem: (value: unknown) => value is Item,
) {
  let before: number | null = null;
  for (let page = 0; page < PAGES; page++) {
    const body = await read({
      threadId,
      view: "activity",
      limit: PAGE_ITEMS,
      maxCharsPerItem: ITEM_CHARS,
      runLimit: 1,
      ...(before === null ? {} : { beforePosition: before }),
    });
    const { items, earlier } = activityPage(body, threadId, isItem);
    yield items;
    if (earlier === null || !Number.isSafeInteger(earlier)) return;
    if (before !== null && earlier >= before) return;
    before = earlier;
  }
}
