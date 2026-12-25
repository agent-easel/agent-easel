import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  CONDITION_ARRIVAL_MAX,
  CONDITION_CHECK_LIMIT,
  type AgentDefinition,
  type ConditionCheck,
  type ConditionRule,
  type FlowBlock,
  type FlowGraph,
} from "@agent-easel/contracts";
import { CONDITION_OTHERWISE, type ExitFlows } from "@agent-easel/domain-validation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { randomId } from "@/lib/ids";
import { incomingSources, newCheck } from "../condition-checks.ts";
import type { FlowWire } from "../flow-graph.ts";
import { PanelHeading, TargetSelect } from "./block-exit-configuration.tsx";
import { CheckRow } from "./condition-check-row.tsx";
import { useRuleWindow } from "./condition-rule-window.ts";
import { fieldIssue, fieldProblem, type BlockIssue } from "./flow-readiness.tsx";
import { SegmentedChoice } from "./segmented-choice.tsx";
import { StatusBadge } from "./status-badge.tsx";

type ConditionBlock = Extract<FlowBlock, { kind: "condition" }>;

type RuleField =
  | "name"
  | "up"
  | "down"
  | "remove"
  | "add-check"
  | `checks.${number}`
  | `checks.${number}.kind`;
export type RuleFocus = { readonly ruleId: string; readonly field: RuleField };

export type RuleEntries = readonly (string | undefined)[];

/** How the editor around a Condition's panel takes part in editing its rules. */
export interface ConditionEditing {
  /** Selecting a readiness issue asks to show and focus a rule's control; a new object asks again. */
  readonly focus: RuleFocus | null;
  readonly entries: ReadonlyMap<string, RuleEntries>;
  readonly onEntries: (ruleId: string, entries: RuleEntries) => void;
}

const maximum = CONDITION_ARRIVAL_MAX.toLocaleString("en-US");
const noEntries: RuleEntries = [];

const MATCHES = [
  ["all", "all"],
  ["any", "any"],
] as const;

/**
 * Moves focus to a rule control once its row is rendered, scrolling it into view first: after a
 * readiness issue is selected, or after a rule action added, moved or removed a row.
 */
function useRuleFocus(
  list: HTMLElement | null,
  rules: readonly ConditionRule[],
  reveal: (index: number) => void,
  requested: RuleFocus | null,
) {
  const pending = useRef<RuleFocus | "add" | null>(null);
  useLayoutEffect(() => {
    if (requested) pending.current = requested;
  }, [requested]);
  useLayoutEffect(() => {
    const target = pending.current;
    if (!target || !list) return;
    if (target === "add") {
      pending.current = null;
      list.parentElement
        ?.querySelector<HTMLElement>("[data-rule-field=add]")
        ?.focus({ preventScroll: true });
      return;
    }
    const index = rules.findIndex((rule) => rule.id === target.ruleId);
    const field = list.querySelector<HTMLElement>(
      `[data-rule-id="${CSS.escape(target.ruleId)}"] [data-rule-field="${target.field}"]`,
    );
    if (index >= 0) reveal(index);
    if (field || index < 0) pending.current = null;
    const control = field?.matches("input,button")
      ? field
      : field?.querySelector<HTMLElement>("input,[role=combobox]");
    control?.focus({ preventScroll: true });
    control?.scrollIntoView({ block: "nearest" });
  });
  return (target: RuleFocus | "add") => {
    pending.current = target;
  };
}

export function ConditionOutputs({
  block,
  graph,
  agents,
  flows,
  scroller,
  editing,
  issues,
  onEdit,
  onWireChange,
}: {
  block: ConditionBlock;
  graph: FlowGraph;
  agents: readonly AgentDefinition[];
  flows: ExitFlows;
  /** The panel's scroll container, which scrolls the rule list with the rest of the panel. */
  scroller: HTMLElement | null;
  editing: ConditionEditing;
  /** The block's readiness issues; a rule row and Otherwise show theirs. */
  issues: readonly BlockIssue[];
  onEdit: (block: FlowBlock) => void;
  onWireChange: (wire: FlowWire, connected: boolean) => void;
}) {
  const [list, setList] = useState<HTMLOListElement | null>(null);
  const { rules } = block;
  const { start, end, tops, height, measure, reveal } = useRuleWindow(scroller, list, rules);
  const focus = useRuleFocus(list, rules, reveal, editing.focus);
  const sources = incomingSources(block.id, { graph, agents, flows });
  const editRules = (next: readonly ConditionRule[]) => onEdit({ ...block, rules: next });
  const actions: RuleActions = {
    edit: (index, rule, entries) => {
      if (entries) editing.onEntries(rule.id, entries);
      if (rule !== rules[index]) editRules(rules.with(index, rule));
    },
    focus: (index, field) => focus({ ruleId: rules[index]!.id, field }),
    move: (index, by, field) => {
      const rule = rules[index]!;
      const next = rules.toSpliced(index, 1).toSpliced(index + by, 0, rule);
      editRules(next);
      focus({ ruleId: rule.id, field });
    },
    remove: (index) => {
      const rule = rules[index]!;
      editing.onEntries(rule.id, noEntries);
      editRules(rules.toSpliced(index, 1));
      const neighbour = rules[index + 1] ?? rules[index - 1];
      focus(neighbour ? { ruleId: neighbour.id, field: "remove" } : "add");
    },
  };
  const target = (exitId: string, label: string) => (
    <TargetSelect
      graph={graph}
      source={{ kind: "exit", sourceBlockId: block.id, exitId }}
      label={label}
      onWireChange={onWireChange}
    />
  );
  // Block-level issues name Otherwise; rule issues name their rule.
  const otherwiseTag = issues.some(
    (item) => item.field === "" && item.issue.code === "condition_output_unconnected",
  )
    ? "Not connected"
    : null;
  return (
    <section aria-label="Outputs" className="grid gap-2">
      <PanelHeading>Outputs</PanelHeading>
      <div className="grid overflow-hidden rounded-lg border">
        {rules.length > 0 && (
          <ol ref={setList} aria-label="Rules" className="relative border-b" style={{ height }}>
            {rules.slice(start, end).map((rule, offset) => (
              <RuleRow
                key={rule.id}
                rule={rule}
                index={start + offset}
                count={rules.length}
                top={tops[start + offset]!}
                measure={measure}
                entries={editing.entries.get(rule.id) ?? noEntries}
                issues={issues}
                sources={sources}
                target={target(rule.id, `output ${rule.name || "unnamed"}`)}
                actions={actions}
              />
            ))}
          </ol>
        )}
        <div
          role="group"
          aria-label={`Output ${CONDITION_OTHERWISE.name}`}
          className="grid gap-2 px-3 py-2.5"
        >
          <span className="flex items-center gap-2 text-sm">
            {CONDITION_OTHERWISE.name}
            {otherwiseTag && (
              <StatusBadge kind="error" className="ml-auto">
                {otherwiseTag}
              </StatusBadge>
            )}
          </span>
          {target(CONDITION_OTHERWISE.id, `output ${CONDITION_OTHERWISE.name}`)}
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="w-fit"
        data-rule-field="add"
        onClick={() => {
          const rule: ConditionRule = {
            id: randomId(),
            name: "",
            match: "all",
            checks: [newCheck],
          };
          editRules([...rules, rule]);
          focus({ ruleId: rule.id, field: "name" });
        }}
      >
        <Plus aria-hidden /> Add rule
      </Button>
    </section>
  );
}

interface RuleActions {
  readonly edit: (index: number, rule: ConditionRule, entries?: RuleEntries) => void;
  readonly focus: (index: number, field: RuleField) => void;
  readonly move: (index: number, by: -1 | 1, field: RuleField) => void;
  readonly remove: (index: number) => void;
}

interface RuleRowProps {
  readonly rule: ConditionRule;
  readonly index: number;
  readonly count: number;
  readonly top: number;
  readonly measure: (row: HTMLElement | null) => (() => void) | undefined;
  readonly entries: RuleEntries;
  readonly issues: readonly BlockIssue[];
  readonly sources: ReturnType<typeof incomingSources>;
  readonly target: ReactNode;
  readonly actions: RuleActions;
}

function RuleRow(props: RuleRowProps) {
  const { rule, index, count, top, measure, target, actions } = props;
  const position = index + 1;
  const label = `Rule ${position}`;
  return (
    <li
      ref={measure}
      aria-label={`${label} ${rule.name || "unnamed"}`}
      aria-posinset={position}
      aria-setsize={count}
      data-rule-id={rule.id}
      className="absolute inset-x-0 grid grid-cols-1 content-start gap-2 border-b px-3 py-2.5 last:border-b-0"
      style={{ top }}
    >
      <div className="flex items-center gap-1">
        <span className="min-w-6 shrink-0 font-mono text-2xs text-muted-foreground">
          {position.toLocaleString("en-US")}
        </span>
        <Input
          aria-label={`${label} output name`}
          data-rule-field="name"
          className="h-7 text-sm"
          placeholder="Output name"
          value={rule.name}
          onChange={(event) => actions.edit(index, { ...rule, name: event.target.value })}
        />
        <RuleButton
          label="Move rule up"
          field="up"
          disabled={index === 0}
          onClick={() => actions.move(index, -1, index === 1 ? "name" : "up")}
        >
          <ArrowUp aria-hidden />
        </RuleButton>
        <RuleButton
          label="Move rule down"
          field="down"
          disabled={index === count - 1}
          onClick={() => actions.move(index, 1, index === count - 2 ? "name" : "down")}
        >
          <ArrowDown aria-hidden />
        </RuleButton>
        <RuleButton label="Remove rule" field="remove" onClick={() => actions.remove(index)}>
          <Trash2 aria-hidden />
        </RuleButton>
      </div>
      <div className="grid grid-cols-1 gap-2 pl-7">
        <RuleChecks {...props} label={label} />
        {target}
      </div>
    </li>
  );
}

function RuleChecks({
  rule,
  index,
  label,
  entries,
  issues,
  sources,
  actions,
}: RuleRowProps & { label: string }) {
  const id = useId();
  const { checks } = rule;
  const tag = fieldIssue(issues, `rules.${index}`);
  const invalidEntry = checks.findIndex((_, at) => entries[at] !== undefined);
  const problemOf = (at: number) =>
    entries[at] !== undefined || fieldProblem(issues, `rules.${index}.checks.${at}`)
      ? `${id}-detail`
      : undefined;
  const editChecks = (next: readonly ConditionCheck[], nextEntries?: RuleEntries) =>
    actions.edit(index, { ...rule, checks: next }, nextEntries);
  const withEntry = (at: number, text: string | undefined) =>
    checks.map((_, position) => (position === at ? text : entries[position]));
  return (
    <>
      {checks.length > 1 && (
        <div className="flex h-6 items-center gap-2 text-xs text-muted-foreground">
          <span id={`${id}-match`}>Match</span>
          <SegmentedChoice
            labelledBy={`${id}-match`}
            value={rule.match}
            options={MATCHES}
            size="sm"
            onChange={(match) => actions.edit(index, { ...rule, match })}
          />
        </div>
      )}
      {checks.map((check, at) => (
        <CheckRow
          key={at}
          check={check}
          label={`${label} check ${at + 1}`}
          field={`checks.${at}`}
          entry={entries[at]}
          problemId={problemOf(at)}
          sources={sources}
          onChange={(next, text) =>
            next === check
              ? actions.edit(index, rule, withEntry(at, text))
              : editChecks(checks.with(at, next), withEntry(at, text))
          }
          onRemove={
            checks.length > 1
              ? () => {
                  editChecks(checks.toSpliced(at, 1), withEntry(at, undefined).toSpliced(at, 1));
                  actions.focus(index, "add-check");
                }
              : undefined
          }
        />
      ))}
      <div className="flex h-6 items-center">
        {checks.length < CONDITION_CHECK_LIMIT && (
          <Button
            variant="ghost"
            size="xs"
            data-rule-field="add-check"
            aria-label={`Add a check to ${label.toLowerCase()}`}
            className="-ml-1.5 text-muted-foreground"
            onClick={() => {
              editChecks([...checks, newCheck]);
              actions.focus(index, `checks.${checks.length}.kind`);
            }}
          >
            <Plus aria-hidden /> Add check
          </Button>
        )}
        {invalidEntry >= 0 ? (
          <StatusBadge id={`${id}-detail`} role="alert" kind="error" className="ml-auto">
            1 to {maximum}
          </StatusBadge>
        ) : (
          tag && (
            <StatusBadge id={`${id}-detail`} kind="error" className="ml-auto">
              {tag}
            </StatusBadge>
          )
        )}
      </div>
    </>
  );
}

function RuleButton({
  label,
  field,
  disabled,
  onClick,
  children,
}: {
  label: string;
  field: RuleField;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          data-rule-field={field}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
