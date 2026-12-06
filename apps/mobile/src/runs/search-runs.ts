import { runNumberText, type RunNavigationEntry } from "@agent-easel/contracts";

const haystack = (row: RunNavigationEntry) =>
  [row.title, row.flowName, row.project.title, row.number === null ? "" : runNumberText(row.number)]
    .join(" ")
    .toLowerCase();

const words = (query: string) =>
  query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");

export function searchRuns(
  rows: readonly RunNavigationEntry[],
  query: string,
): readonly RunNavigationEntry[] {
  const needed = words(query);
  if (needed.length === 0) return rows;
  return rows.filter((row) => {
    const text = haystack(row);
    return needed.every((word) => text.includes(word));
  });
}
