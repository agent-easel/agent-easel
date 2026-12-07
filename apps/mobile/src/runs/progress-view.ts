import type { ProgressJoin, ProgressSubflow, ProgressVisit } from "@agent-easel/domain-validation";
import type { RunStateKind } from "../theme/tokens.ts";

export interface ProgressRowView {
  readonly key: string;
  readonly title: string;
  readonly state: RunStateKind;
  readonly at: string;
  readonly exit: string | null;
  readonly visits: string | null;
  readonly progress: string | null;
  readonly opens: boolean;
  readonly invocationId: string | null;
}

type BlockRow = ProgressVisit | ProgressJoin | ProgressSubflow;

const ordinals = ["th", "st", "nd", "rd"];

const ordinal = (value: number) => {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${ordinals[value % 10] ?? "th"}`;
};

export function visitTag(visit: number): string | null {
  return visit > 1 ? `${ordinal(visit)} visit` : null;
}

export function parallelLabel(branches: number): string {
  return `Parallel · ${branches} ${branches === 1 ? "branch" : "branches"}`;
}

export function subflowRowTitle(row: ProgressSubflow): string {
  return row.name;
}

const joinProgress = (row: ProgressJoin) => {
  if (row.arrived === null) return "round cancelled";
  const arrived = `${row.arrived} of ${row.sources} arrived`;
  return row.round > 1 ? `${arrived} · round ${row.round}` : arrived;
};

export function progressRowView(row: BlockRow): ProgressRowView {
  return {
    key: row.key,
    title: row.name,
    state: row.attention ?? row.state,
    at: row.at,
    exit: "exit" in row && row.exit ? row.exit.name : null,
    visits: visitTag(row.visit),
    progress: row.kind === "join" ? joinProgress(row) : null,
    opens: row.kind === "subflow",
    invocationId: row.kind === "subflow" ? row.invocation.id : null,
  };
}
