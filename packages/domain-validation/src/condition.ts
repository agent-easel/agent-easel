import {
  CONDITION_ARRIVAL_MAX,
  CONDITION_CHECK_LIMIT,
  CONDITION_OTHERWISE_ID,
  CONDITION_PHRASE_LENGTH_LIMIT,
  CONDITION_PHRASE_LIMIT,
  type ConditionCheck,
  type ConditionRule,
  type FlowBlockInput,
  type FlowGraphInput,
} from "@agent-easel/contracts";
import { CONDITION_OTHERWISE, isId, isRecord, type IssueReporter } from "./block-exits.ts";

type ConditionBlock = Extract<FlowBlockInput, { kind: "condition" }>;

const RULE_FIELDS = ["id", "name", "match", "checks"];

const CHECK_FIELDS: ReadonlyMap<unknown, ReadonlyMap<unknown, readonly string[]>> = new Map([
  [
    "arrival",
    new Map([
      ["at-least", ["number"]],
      ["at-most", ["number"]],
    ]),
  ],
  [
    "message",
    new Map([
      ["contains-any", ["phrases"]],
      ["contains-none", ["phrases"]],
      ["empty", []],
      ["not-empty", []],
    ]),
  ],
  [
    "source",
    new Map([
      ["is", ["blockId", "exitId"]],
      ["is-not", ["blockId", "exitId"]],
    ]),
  ],
  [
    "flow-input",
    new Map([
      ["contains-any", ["phrases"]],
      ["contains-none", ["phrases"]],
    ]),
  ],
]);

export function conditionCheckFields(check: Record<string, unknown>): string[] | undefined {
  const fields = CHECK_FIELDS.get(check.kind)?.get(check.operator);
  return fields && ["kind", "operator", ...fields];
}

const isArrivalNumber = (value: unknown) =>
  value === null ||
  (typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= CONDITION_ARRIVAL_MAX);

const isPhrase = (value: unknown) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.trim().length <= CONDITION_PHRASE_LENGTH_LIMIT;

function checkConditionCheck(check: unknown, path: string, issue: IssueReporter) {
  const fields = isRecord(check) ? conditionCheckFields(check) : undefined;
  if (!isRecord(check) || !fields) {
    issue(
      "invalid_condition_check",
      path,
      "Use an arrival, message, source or flow-input check with one of its operators.",
    );
    return;
  }
  if (Object.keys(check).some((key) => !fields.includes(key)))
    issue(
      "condition_check_fields_forbidden",
      path,
      `This check has only these fields: ${fields.join(", ")}.`,
    );
  if (fields.includes("number") && !isArrivalNumber(check.number))
    issue(
      "invalid_condition_arrival",
      `${path}.number`,
      `Enter a whole arrival number from 1 to ${CONDITION_ARRIVAL_MAX}, or leave it empty.`,
    );
  if (
    fields.includes("phrases") &&
    (!Array.isArray(check.phrases) ||
      check.phrases.length > CONDITION_PHRASE_LIMIT ||
      !check.phrases.every(isPhrase))
  )
    issue(
      "invalid_condition_phrases",
      `${path}.phrases`,
      `List up to ${CONDITION_PHRASE_LIMIT} phrases of 1 to ${CONDITION_PHRASE_LENGTH_LIMIT} characters.`,
    );
  if (
    fields.includes("blockId") &&
    ((check.blockId !== null && !isId(check.blockId)) ||
      (check.exitId !== null && (check.blockId === null || !isId(check.exitId))))
  )
    issue(
      "invalid_condition_source",
      `${path}.blockId`,
      "Name a block and one of its exits, a block with no exit for any of them, or neither.",
    );
}

function checkConditionRule(rule: unknown, path: string, ids: Set<string>, issue: IssueReporter) {
  if (!isRecord(rule)) {
    issue("invalid_condition_rule", path, "Supply a rule with an ID, name, match and checks.");
    return;
  }
  if (Object.keys(rule).some((key) => !RULE_FIELDS.includes(key)))
    issue(
      "condition_rule_fields_forbidden",
      path,
      "A Condition rule has only an ID, a name, a match and its checks.",
    );
  if (!isId(rule.id) || ids.has(rule.id))
    issue(
      "invalid_condition_rule_id",
      `${path}.id`,
      `Rule IDs must be unique within the Condition and differ from "${CONDITION_OTHERWISE_ID}".`,
    );
  else ids.add(rule.id);
  if (typeof rule.name !== "string")
    issue("invalid_condition_rule_name", `${path}.name`, "Name the rule's output as text.");
  if (rule.match !== "all" && rule.match !== "any")
    issue("invalid_condition_match", `${path}.match`, 'Use "all" or "any" for match.');
  if (!Array.isArray(rule.checks) || rule.checks.length > CONDITION_CHECK_LIMIT) {
    issue(
      "invalid_condition_checks",
      `${path}.checks`,
      `List up to ${CONDITION_CHECK_LIMIT} checks.`,
    );
    return;
  }
  rule.checks.forEach((check: unknown, index) =>
    checkConditionCheck(check, `${path}.checks.${index}`, issue),
  );
}

export function checkCondition(block: Record<string, unknown>, path: string, issue: IssueReporter) {
  const otherwise = block.otherwise;
  if (
    !isRecord(otherwise) ||
    Object.keys(otherwise).length !== 1 ||
    otherwise.id !== CONDITION_OTHERWISE_ID
  )
    issue(
      "invalid_condition_otherwise",
      `${path}.otherwise`,
      `A Condition ends with the fixed Otherwise output, {"id": "${CONDITION_OTHERWISE_ID}"}.`,
    );
  if (!Array.isArray(block.rules)) {
    issue("invalid_condition_rules", `${path}.rules`, "Supply the Condition's rules in order.");
    return;
  }
  const ids = new Set([CONDITION_OTHERWISE_ID]);
  block.rules.forEach((rule: unknown, i) =>
    checkConditionRule(rule, `${path}.rules.${i}`, ids, issue),
  );
}

export const trimConditionRule = (rule: ConditionRule): ConditionRule => ({
  ...rule,
  name: rule.name.trim(),
  checks: rule.checks.map((check) =>
    "phrases" in check
      ? { ...check, phrases: check.phrases.map((phrase) => phrase.trim()) }
      : check,
  ),
});

export function withSourceIds<Block extends { readonly kind: string }>(
  block: Block,
  idOf: (blockId: string) => string,
): Block;
export function withSourceIds(block: FlowBlockInput, idOf: (blockId: string) => string) {
  if (block.kind !== "condition") return block;
  const checks = (rule: ConditionRule) =>
    rule.checks.map((check) =>
      check.kind === "source" && check.blockId !== null
        ? { ...check, blockId: idOf(check.blockId) }
        : check,
    );
  return { ...block, rules: block.rules.map((rule) => ({ ...rule, checks: checks(rule) })) };
}

type ArrivalRange = { readonly from: number; readonly to: number };

const checkRange = (check: ConditionCheck): ArrivalRange | undefined => {
  if (check.kind !== "arrival" || check.number === null) return undefined;
  return check.operator === "at-least"
    ? { from: check.number, to: Infinity }
    : { from: 1, to: check.number };
};

function ruleArrivals(rule: ConditionRule) {
  const ranges = rule.checks.flatMap((check) => checkRange(check) ?? []);
  const certain = ranges.length === rule.checks.length;
  if (rule.match === "any")
    return { always: ranges, possible: certain ? ranges : [{ from: 1, to: Infinity }] };
  const overlap = {
    from: Math.max(1, ...ranges.map((range) => range.from)),
    to: Math.min(Infinity, ...ranges.map((range) => range.to)),
  };
  return { always: certain ? [overlap] : [], possible: [overlap] };
}

class TakenArrivals {
  through = 0;
  onwardFrom = Infinity;

  add({ from, to }: ArrivalRange) {
    if (from > to) return;
    if (from <= this.through + 1) this.through = Math.max(this.through, to);
    if (to >= this.onwardFrom - 1) this.onwardFrom = Math.min(this.onwardFrom, from);
  }

  get all() {
    return this.through >= this.onwardFrom - 1;
  }

  holds({ from, to }: ArrivalRange) {
    return this.all || to <= this.through || from >= this.onwardFrom;
  }
}

type RuleReport = (code: string, field: string, message: string) => void;

function checksComplete(
  rule: ConditionRule,
  wired: (blockId: string, exitId: string | null) => boolean,
  report: RuleReport,
) {
  let complete = true;
  const missing: RuleReport = (...issue) => {
    complete = false;
    report(...issue);
  };
  if (!rule.checks.length) missing("condition_checks_required", ".checks", "needs a check.");
  rule.checks.forEach((check, k) => {
    const path = `.checks.${k}`;
    if ("number" in check && check.number === null)
      missing("condition_arrival_required", `${path}.number`, "needs an arrival number.");
    if ("phrases" in check && !check.phrases.length)
      missing("condition_phrases_required", `${path}.phrases`, "needs a phrase to look for.");
    if (check.kind !== "source") return;
    if (check.blockId === null)
      missing(
        "condition_source_required",
        `${path}.blockId`,
        "needs the block a message came from.",
      );
    else if (!wired(check.blockId, check.exitId))
      missing(
        "condition_source_unconnected",
        `${path}.blockId`,
        "checks for a block or exit that is not connected to this Condition. Connect it or choose another.",
      );
  });
  return complete;
}

function wiredInto(connections: FlowGraphInput["connections"], conditionId: string) {
  let sources: Set<string> | undefined;
  return (blockId: string, exitId: string | null) => {
    sources ??= new Set(
      connections.flatMap((edge) =>
        edge.targetEndingId === undefined && edge.targetBlockId === conditionId
          ? [
              JSON.stringify([edge.sourceBlockId]),
              JSON.stringify([edge.sourceBlockId, edge.exitId]),
            ]
          : [],
      ),
    );
    return sources.has(JSON.stringify(exitId === null ? [blockId] : [blockId, exitId]));
  };
}

export function conditionReadiness(
  block: ConditionBlock,
  connections: FlowGraphInput["connections"],
  label: string,
  path: string,
  add: IssueReporter,
) {
  const names = new Set([CONDITION_OTHERWISE.name]);
  const wired = wiredInto(connections, block.id);
  const taken = new TakenArrivals();
  block.rules.forEach((rule, j) => {
    const name = rule.name.trim();
    const row = `${label}: rule ${j + 1}${name ? ` "${name}"` : ""}`;
    const report: RuleReport = (code, field, message) =>
      add(code, `${path}.rules.${j}${field}`, `${row} ${message}`);
    if (!name) report("condition_rule_name_required", ".name", "needs an output name.");
    else if (names.has(name))
      report(
        "condition_rule_name_duplicate",
        ".name",
        "has the same name as another output of the Condition. Rename it.",
      );
    names.add(name);
    if (!checksComplete(rule, wired, report)) return;
    const { always, possible } = ruleArrivals(rule);
    if (possible.every(({ from, to }) => from > to)) {
      report(
        "condition_rule_impossible",
        ".checks",
        "is never selected: no arrival number passes all its checks.",
      );
      return;
    }
    if (possible.every((range) => taken.holds(range))) {
      report(
        "condition_rule_shadowed",
        ".checks",
        "is never selected: earlier rules already match every arrival it could. Move it up or change its checks.",
      );
      return;
    }
    always.forEach((range) => taken.add(range));
    if (taken.all)
      report(
        "condition_otherwise_unreachable",
        ".checks",
        "leaves no arrival for Otherwise, which is then never selected. Change its checks.",
      );
  });
}

export function conditionStartReady(
  block: ConditionBlock,
  connections: FlowGraphInput["connections"],
) {
  let ready = true;
  const add: IssueReporter = () => {
    ready = false;
  };
  checkCondition({ ...block }, "", add);
  if (!ready) return false;
  conditionReadiness(block, connections, "", "", add);
  const outputs = new Set([CONDITION_OTHERWISE.id, ...block.rules.map((rule) => rule.id)]);
  return (
    ready &&
    connections.every((edge) => edge.sourceBlockId !== block.id || outputs.has(edge.exitId))
  );
}

export interface ConditionArrival {
  readonly number: number;
  readonly message: string;
  readonly flowInput: string;
  readonly sourceBlockId: string | null;
  readonly exitId: string | null;
}

const UNSPACED_SCRIPT = String.raw`[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}]`;
const WORD_CHARACTER = String.raw`(?!${UNSPACED_SCRIPT})[\p{L}\p{M}\p{N}]`;
const STARTS_WITH_WORD = new RegExp(`^${WORD_CHARACTER}`, "u");
const ENDS_IN_WORD = new RegExp(`${WORD_CHARACTER}$`, "u");

const comparable = (text: string) => text.normalize("NFC").toLowerCase();

function containsAtWordStart(text: string, phrase: string) {
  const anywhere = !STARTS_WITH_WORD.test(phrase);
  for (let at = text.indexOf(phrase); at !== -1; at = text.indexOf(phrase, at + 1))
    if (anywhere || !ENDS_IN_WORD.test(text.slice(Math.max(0, at - 2), at))) return true;
  return false;
}

function checkMatches(check: ConditionCheck, arrival: ConditionArrival) {
  switch (check.kind) {
    case "arrival":
      if (check.number === null) return false;
      return check.operator === "at-least"
        ? arrival.number >= check.number
        : arrival.number <= check.number;
    case "source": {
      const from =
        arrival.sourceBlockId === check.blockId &&
        (check.exitId === null || arrival.exitId === check.exitId);
      return check.operator === "is" ? from : !from;
    }
    case "message":
    case "flow-input": {
      const text = check.kind === "message" ? arrival.message : arrival.flowInput;
      if (!("phrases" in check)) return (check.operator === "empty") === !text.trim();
      const found = check.phrases.some((phrase) => containsAtWordStart(text, comparable(phrase)));
      return check.operator === "contains-any" ? found : !found;
    }
  }
}

export function selectedConditionRule(
  rules: readonly ConditionRule[],
  arrival: ConditionArrival,
): ConditionRule | undefined {
  const compared = {
    ...arrival,
    message: comparable(arrival.message),
    flowInput: comparable(arrival.flowInput),
  };
  return rules.find((rule) =>
    rule.match === "all"
      ? rule.checks.every((check) => checkMatches(check, compared))
      : rule.checks.some((check) => checkMatches(check, compared)),
  );
}
