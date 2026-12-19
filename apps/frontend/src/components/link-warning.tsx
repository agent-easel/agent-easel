import { createContext, useContext } from "react";
import { X } from "lucide-react";
import { ProblemCard } from "./problem-card.tsx";
import { Button } from "./ui/button";

export interface LinkWarningState {
  readonly target: string;
  readonly reason: string;
  readonly message?: string;
}

export const LinkWarningContext = createContext<{
  warning: LinkWarningState | null;
  dismiss: () => void;
}>({ warning: null, dismiss: () => {} });

export function LinkWarning({ context }: { context: string }) {
  const { warning, dismiss } = useContext(LinkWarningContext);
  if (!warning) return null;
  return (
    <div className="relative m-3 mb-0 shrink-0">
      <ProblemCard
        tone="attention"
        density="compact"
        label="Link can't be opened"
        className="pr-12"
        title={
          warning.message ??
          `That link can't be opened — ${warning.target} isn't available on this server. You're still on ${context}.`
        }
      >
        {warning.reason}
      </ProblemCard>
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-2 right-2"
        aria-label="Dismiss link warning"
        onClick={dismiss}
      >
        <X aria-hidden className="size-4" />
      </Button>
    </div>
  );
}
