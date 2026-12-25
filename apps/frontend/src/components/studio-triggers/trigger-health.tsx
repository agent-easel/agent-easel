import type { TriggerDefinition } from "@agent-easel/contracts";
import { StatusBadge } from "../status-badge.tsx";
import { counted } from "@/lib/utils";

/** How many Triggers a problem stops, as Studio's attention marks announce it. */
export const triggersInError = (count: number) => `${counted(count, "Trigger")} in Error`;

/** Figma Trigger/Status: Problem while a problem stops every check, Healthy after a clean check,
 * and nothing before the first completed check. */
export function TriggerHealth({ trigger }: { trigger: TriggerDefinition }) {
  if (!trigger.error && !trigger.latestCheck) return null;
  return trigger.error ? (
    <StatusBadge kind="problem" />
  ) : (
    <StatusBadge kind="success">Healthy</StatusBadge>
  );
}
