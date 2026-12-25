import { useId, type ReactNode } from "react";
import { X } from "lucide-react";
import {
  CONDITION_ARRIVAL_MAX,
  CONDITION_PHRASE_LENGTH_LIMIT,
  CONDITION_PHRASE_LIMIT,
  type ConditionCheck,
} from "@agent-easel/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CONDITION_CHECKS,
  checkOfKind,
  checkWithOperator,
  type CheckKind,
  type CheckOperator,
  type incomingSources,
} from "../condition-checks.ts";
import { ChoiceMenu, type MenuChoice } from "./choice-menu.tsx";
import { fieldAria } from "./field-state.ts";
import { PhraseInput } from "./phrase-input.tsx";

const kinds = Object.entries(CONDITION_CHECKS).map(([id, { label }]): MenuChoice => ({
  id,
  label,
}));

const selectClass =
  "h-7 w-auto max-w-full gap-1 border-input bg-background pr-1.5 pl-2 text-xs has-[>svg]:pr-1.5 has-[>svg]:pl-2 [&>svg]:size-3";

function arrivalNumber(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return /^[1-9]\d*$/.test(trimmed) && value <= CONDITION_ARRIVAL_MAX ? value : undefined;
}

interface CheckRowProps {
  readonly check: ConditionCheck;
  readonly label: string;
  readonly field: string;
  readonly entry: string | undefined;
  readonly problemId: string | undefined;
  readonly sources: ReturnType<typeof incomingSources>;
  readonly onChange: (check: ConditionCheck, entry?: string) => void;
  readonly onRemove?: (() => void) | undefined;
}

export function CheckRow(props: CheckRowProps) {
  const { check, label, field, entry, onChange, onRemove } = props;
  const id = useId();
  const { operators } = CONDITION_CHECKS[check.kind];
  return (
    <div role="group" aria-label={label} className="flex items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-wrap gap-1">
        <span data-rule-field={`${field}.kind`} className="contents">
          <ChoiceMenu
            id={`${id}-kind`}
            label={label}
            value={check.kind}
            choices={kinds}
            disabled={false}
            placeholder=""
            className={selectClass}
            popupClassName="w-40"
            onChange={(kind) => onChange(checkOfKind(check, kind as CheckKind))}
          />
        </span>
        <ChoiceMenu
          id={`${id}-operator`}
          label={`${label} operator`}
          value={check.operator}
          choices={operators.map(([operator, text]) => ({ id: operator, label: text }))}
          disabled={false}
          placeholder=""
          className={selectClass}
          popupClassName="w-40"
          onChange={(operator) =>
            onChange(checkWithOperator(check, operator as CheckOperator), entry)
          }
        />
        <span data-rule-field={field} className="contents">
          <CheckValue {...props} id={`${id}-value`} />
        </span>
      </div>
      {onRemove && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${label.toLowerCase()}`}
          className="text-muted-foreground"
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

function CheckValue({
  id,
  check,
  label,
  entry,
  problemId,
  sources,
  onChange,
}: CheckRowProps & { id: string }): ReactNode {
  if (check.kind === "arrival")
    return (
      <Input
        id={id}
        aria-label={`${label} arrival number`}
        {...fieldAria(problemId)}
        inputMode="numeric"
        className="h-7 w-0 min-w-10 flex-1 px-2 text-xs"
        value={entry ?? check.number ?? ""}
        onChange={(event) => {
          const text = event.target.value;
          const number = arrivalNumber(text);
          if (number === undefined) onChange(check, text);
          else onChange(number === check.number ? check : { ...check, number });
        }}
      />
    );
  if (check.kind === "source")
    return (
      <SourceMenu
        id={id}
        check={check}
        label={label}
        problemId={problemId}
        sources={sources}
        onChange={onChange}
      />
    );
  if (!("phrases" in check)) return null;
  return (
    <div className="min-w-0 basis-full">
      <PhraseInput
        label={`${label} phrases`}
        phrases={check.phrases}
        limit={CONDITION_PHRASE_LIMIT}
        maxLength={CONDITION_PHRASE_LENGTH_LIMIT}
        problem={fieldAria(problemId)}
        onChange={(phrases) => onChange({ ...check, phrases })}
      />
    </div>
  );
}

const sourceKey = (blockId: string | null, exitId: string | null) =>
  blockId === null ? "" : JSON.stringify([blockId, exitId]);

function SourceMenu({
  id,
  check,
  label,
  problemId,
  sources,
  onChange,
}: {
  id: string;
  check: Extract<ConditionCheck, { kind: "source" }>;
  label: string;
  problemId: string | undefined;
  sources: CheckRowProps["sources"];
  onChange: CheckRowProps["onChange"];
}) {
  const choices = sources.flatMap((source) => [
    { blockId: source.id, exitId: null, label: source.name },
    ...source.exits
      .filter(
        (exit) =>
          source.exits.length > 1 || (check.blockId === source.id && check.exitId === exit.id),
      )
      .map((exit) => ({
        blockId: source.id,
        exitId: exit.id,
        label: `${source.name} · ${exit.name}`,
      })),
  ]);
  return (
    <ChoiceMenu
      id={id}
      label={`${label} block`}
      value={sourceKey(check.blockId, check.exitId)}
      choices={choices.map((choice) => ({
        id: sourceKey(choice.blockId, choice.exitId),
        label: choice.label,
      }))}
      unlistedLabel="Not connected"
      disabled={false}
      placeholder="Choose a block"
      empty="No blocks connect here"
      describedBy={problemId}
      problemTone="error"
      className={`${selectClass} w-0 min-w-28 flex-1`}
      onChange={(key) => {
        const choice = choices.find((item) => sourceKey(item.blockId, item.exitId) === key);
        if (choice) onChange({ ...check, blockId: choice.blockId, exitId: choice.exitId });
      }}
    />
  );
}
