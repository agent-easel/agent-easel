import { AgentTextPreview } from "./agent-text.tsx";
import { useMutationsAllowed } from "@/client-gate";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import type { HumanOccurrence, RunDetail } from "@agent-easel/contracts";
import { ChoiceMenu } from "./choice-menu.tsx";
import { ProblemCard } from "./problem-card.tsx";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "../api.ts";
import { blockExitRecipients, capturedExits } from "../flow-graph.ts";
import { clockTime } from "../time-format.ts";
import { exitDisplayName } from "../connection-label.ts";
import { fieldLabelClass } from "./page.tsx";
import { useRequest } from "../use-request.ts";

function decisionLabel(
  recipientsOf: ReturnType<typeof blockExitRecipients>,
  exit: { id: string; name: string },
) {
  const recipients = recipientsOf(exit.id).filter(Boolean);
  return recipients.length
    ? `${exit.name} → ${recipients.join(", ")}`
    : `${exit.name} — ends this branch`;
}

function submitBlocker({
  online,
  confirming,
  decided,
  messageMissing,
}: {
  online: boolean;
  confirming: boolean;
  decided: boolean;
  messageMissing: boolean;
}) {
  if (!online) return "AgentEasel offline";
  if (confirming) return "A Discord confirmation is waiting";
  if (!decided) return "Choose a decision first";
  if (messageMissing) return "Add your changes";
  return null;
}

function useStillBefore(until: string | null) {
  const [passed, setPassed] = useState<string | null>(null);
  useEffect(() => {
    if (!until) return;
    const timer = window.setTimeout(
      () => setPassed(until),
      Math.max(0, Date.parse(until) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [until]);
  return until !== null && passed !== until;
}

function useHumanAnswer(occurrenceId: string) {
  const request = useRequest();
  const send = (exitId: string, message: string, onSent: () => void) =>
    request.send(
      () => api.answerHumanOccurrence(occurrenceId, { exitId, message }).then(onSent),
      "Could not submit this answer.",
    );
  return { error: request.error, busy: request.busy, send };
}

export function HumanResponseForm({
  run,
  blockName,
  source,
  occurrence,
}: {
  run: RunDetail;
  blockName: string;
  source: string | null;
  occurrence: HumanOccurrence;
}) {
  const [exitId, setExitId] = useState("");
  const [message, setMessage] = useState("");
  const { error, busy, send } = useHumanAnswer(occurrence.id);
  const online = useMutationsAllowed();
  const confirming = useStillBefore(occurrence.chatConfirmationUntil);
  const exits = capturedExits(run.definitions, occurrence.blockId);
  const recipients = useMemo(
    () => blockExitRecipients(run.definitions.flow.graph, occurrence.blockId),
    [run.definitions.flow.graph, occurrence.blockId],
  );
  const selected = exits.find((exit) => exit.id === exitId);
  const messageRequired = !!selected?.messageRequired;
  const blocker = submitBlocker({
    online,
    confirming,
    decided: !!selected,
    messageMissing: messageRequired && !message.trim(),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (selected && !blocker) void send(selected.id, message, () => setMessage(""));
  }
  const locked = busy || !online || confirming;
  return (
    <form aria-label={`Answer ${blockName}`} className="flex flex-col gap-3" onSubmit={submit}>
      {occurrence.context && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <AgentTextPreview
            text={occurrence.context}
            readLabel="Read full context"
            variant="needs-input"
            heading={{
              kind: "text",
              title: `${blockName} · context`,
              provenance: [source, clockTime(occurrence.appearedAt)].filter(Boolean).join(" · "),
              t3Link: null,
            }}
          />
        </div>
      )}
      <DecisionSelect
        value={exitId}
        disabled={locked}
        options={exits.map((exit) => ({
          id: exit.id,
          label: decisionLabel(recipients, {
            id: exit.id,
            name: exitDisplayName(exit),
          }),
        }))}
        onChange={setExitId}
      />
      <ResponseField
        messageRequired={messageRequired}
        disabled={locked}
        value={message}
        onChange={setMessage}
      />
      {error && (
        <ProblemCard tone="error" density="compact" title="Couldn’t submit your answer">
          {error}
        </ProblemCard>
      )}
      <SubmitAnswer busy={busy} blocker={blocker} />
    </form>
  );
}

function SubmitAnswer({ busy, blocker }: { busy: boolean; blocker: string | null }) {
  const reasonId = useId();
  const reason = busy ? null : blocker;
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <Button
        type="submit"
        variant={busy || blocker ? "outline" : "default"}
        disabled={busy || !!blocker}
        aria-describedby={reason ? reasonId : undefined}
      >
        {busy ? "Submitting…" : "Submit answer"}
      </Button>
      {reason && (
        <p id={reasonId} className="text-xs text-muted-foreground">
          {reason}
        </p>
      )}
    </div>
  );
}

function DecisionSelect({
  value,
  disabled,
  options,
  onChange,
}: {
  value: string;
  disabled: boolean;
  options: readonly { id: string; label: string }[];
  onChange: (exitId: string) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className={fieldLabelClass}>
        Decision
      </Label>
      <ChoiceMenu
        id={id}
        label="Decision"
        value={value}
        choices={options}
        disabled={disabled}
        placeholder="Choose a decision"
        className="h-8 border-input bg-background"
        required
        onChange={onChange}
      />
    </div>
  );
}

function ResponseField({
  messageRequired,
  disabled,
  value,
  onChange,
}: {
  messageRequired: boolean;
  disabled: boolean;
  value: string;
  onChange: (message: string) => void;
}) {
  const label = messageRequired ? "Requested changes (required)" : "Response (optional)";
  const ariaLabel = messageRequired ? "Requested changes" : "Response";
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className={fieldLabelClass}>
        {label}
      </Label>
      <Textarea
        id={id}
        placeholder="Type your response…"
        aria-label={ariaLabel}
        required={messageRequired}
        disabled={disabled}
        maxLength={100000}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
