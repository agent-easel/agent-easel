import type { RunNavigationEntry } from "@agent-easel/contracts";

export interface InboxGroups {
  readonly needsYou: readonly RunNavigationEntry[];
  readonly working: readonly RunNavigationEntry[];
  readonly newResults: readonly RunNavigationEntry[];
}

export interface InboxView {
  readonly now: string;
  readonly lastViewedAt: (runId: string) => string | undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const NEW_RESULTS_WINDOW_MS = 7 * DAY_MS;

const newestFirst = (a: RunNavigationEntry, b: RunNavigationEntry) =>
  Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);

const needsOwner = (row: RunNavigationEntry) =>
  !row.presentation.snoozed && (row.attention.problem || row.attention.needsInput);

const received = (row: RunNavigationEntry) => row.result !== null && !row.result.outputMissing;

const settledSince = (row: RunNavigationEntry, view: InboxView) => {
  const viewed = view.lastViewedAt(row.id);
  return Date.parse(row.lastActivityAt) > (viewed === undefined ? 0 : Date.parse(viewed));
};

const withinRecentWindow = (row: RunNavigationEntry, view: InboxView) =>
  Date.parse(view.now) - Date.parse(row.lastActivityAt) <= NEW_RESULTS_WINDOW_MS;

export function groupInboxRuns(rows: readonly RunNavigationEntry[], view: InboxView): InboxGroups {
  const needsYou = rows.filter(needsOwner);
  const rest = rows.filter((row) => !needsOwner(row));
  const newResults = rest.filter(
    (row) =>
      row.lifecycle === "settled" &&
      received(row) &&
      settledSince(row, view) &&
      withinRecentWindow(row, view),
  );
  const working = rest.filter((row) => row.lifecycle === "active");
  return {
    needsYou: needsYou.sort(newestFirst),
    working: working.sort(newestFirst),
    newResults: newResults.sort(newestFirst),
  };
}
