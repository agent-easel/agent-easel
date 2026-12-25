import type { ConditionCheck, ConditionRule, FlowBlock, FlowGraph } from "@agent-easel/contracts";
import { effectiveExits, joinSlots, type ExitFlows } from "@agent-easel/domain-validation";
import { exitDisplayName } from "./connection-label.ts";

export type CheckKind = ConditionCheck["kind"];
export type CheckOperator = ConditionCheck["operator"];

interface CheckWords {
  readonly label: string;
  readonly operators: readonly (readonly [CheckOperator, string])[];
}

const PHRASE_OPERATORS = [
  ["contains-any", "contains any of"],
  ["contains-none", "contains none of"],
] as const;

export const CONDITION_CHECKS: Readonly<Record<CheckKind, CheckWords>> = {
  message: {
    label: "Message",
    operators: [...PHRASE_OPERATORS, ["empty", "is empty"], ["not-empty", "is not empty"]],
  },
  source: {
    label: "Came from",
    operators: [
      ["is", "is"],
      ["is-not", "is not"],
    ],
  },
  "flow-input": { label: "Flow input", operators: PHRASE_OPERATORS },
  arrival: {
    label: "Arrival number",
    operators: [
      ["at-least", "at least"],
      ["at-most", "at most"],
    ],
  },
};

const BLANK_CHECKS = {
  message: { kind: "message", operator: "contains-any", phrases: [] },
  source: { kind: "source", operator: "is", blockId: null, exitId: null },
  "flow-input": { kind: "flow-input", operator: "contains-any", phrases: [] },
  arrival: { kind: "arrival", operator: "at-least", number: null },
} as const satisfies Record<CheckKind, ConditionCheck>;

export const newCheck: ConditionCheck = BLANK_CHECKS.message;

const phrasesOf = (check: ConditionCheck) => ("phrases" in check ? check.phrases : []);

export function checkOfKind(check: ConditionCheck, kind: CheckKind): ConditionCheck {
  if (kind === check.kind) return check;
  const blank = BLANK_CHECKS[kind];
  return "phrases" in blank ? { ...blank, phrases: phrasesOf(check) } : blank;
}

export function checkWithOperator(check: ConditionCheck, operator: CheckOperator): ConditionCheck {
  if (check.kind === "message")
    return operator === "empty" || operator === "not-empty"
      ? { kind: "message", operator }
      : {
          kind: "message",
          operator: operator as "contains-any" | "contains-none",
          phrases: phrasesOf(check),
        };
  return { ...check, operator } as ConditionCheck;
}

export type RuleEntries = readonly (string | undefined)[];

export const invalidEntries = ({ checks }: ConditionRule, typed: RuleEntries): RuleEntries =>
  checks.map((check, at) => (check.kind === "arrival" ? typed[at] : undefined));

type FlowNames = {
  readonly graph: FlowGraph;
  readonly agents: Parameters<typeof effectiveExits>[1];
  readonly flows?: ExitFlows | undefined;
};

const blockDisplayName = (block: FlowBlock | undefined) =>
  block ? block.name || "Unnamed block" : "Missing block";

const exitNames = (block: FlowBlock, { agents, flows }: Omit<FlowNames, "graph">) =>
  new Map(
    effectiveExits(block, agents, flows).map((exit) => [exit.id, exitDisplayName(exit, "Output")]),
  );

export function incomingSources(blockId: string, names: FlowNames) {
  const blocks = new Map(names.graph.blocks.map((block) => [block.id, block]));
  return joinSlots(names.graph, blockId).flatMap(({ sourceBlockId, exitIds }) => {
    const source = blocks.get(sourceBlockId);
    if (!source) return [];
    const exits = exitNames(source, names);
    return [
      {
        id: source.id,
        name: blockDisplayName(source),
        exits: exitIds.map((id) => ({ id, name: exits.get(id) || id })),
      },
    ];
  });
}

function sourceText(blockId: string | null, exitId: string | null, names: FlowNames) {
  if (blockId === null) return "…";
  const block = names.graph.blocks.find((item) => item.id === blockId);
  const name = blockDisplayName(block);
  if (!block || exitId === null) return name;
  return `${name} · ${exitNames(block, names).get(exitId) ?? "Missing exit"}`;
}

const numbers = new Intl.NumberFormat("en-US");
const numberText = (number: number | null) => (number === null ? "…" : numbers.format(number));

function firstPhrase([first, ...more]: readonly string[]) {
  if (first === undefined) return "…";
  return more.length ? `“${first}” +${more.length}` : `“${first}”`;
}

function checkSummary(check: ConditionCheck, names: FlowNames): string {
  switch (check.kind) {
    case "arrival":
      return `arrival ${check.operator === "at-least" ? "≥" : "≤"} ${numberText(check.number)}`;
    case "source":
      return `${check.operator === "is" ? "" : "not "}from ${sourceText(check.blockId, check.exitId, names)}`;
    case "message":
    case "flow-input": {
      if (!("phrases" in check))
        return check.operator === "empty" ? "empty message" : "any message text";
      const subject = check.kind === "message" ? "" : "Flow input ";
      const verb = check.operator === "contains-any" ? "contains" : "without";
      return `${subject}${verb} ${firstPhrase(check.phrases)}`;
    }
  }
}

export const ruleSummary = (rule: ConditionRule, names: FlowNames) =>
  rule.checks.length
    ? rule.checks
        .map((check) => checkSummary(check, names))
        .join(rule.match === "all" ? ", " : " or ")
    : "no checks yet";

export function checkText(check: ConditionCheck, names: FlowNames): string {
  const { label, operators } = CONDITION_CHECKS[check.kind];
  const operator = operators.find(([id]) => id === check.operator)![1];
  const compared =
    check.kind === "arrival"
      ? numberText(check.number)
      : check.kind === "source"
        ? sourceText(check.blockId, check.exitId, names)
        : phrasesOf(check)
            .map((phrase) => `“${phrase}”`)
            .join(", ");
  return [label, operator, compared].filter(Boolean).join(" ");
}
