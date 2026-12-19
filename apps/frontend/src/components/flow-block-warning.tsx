import { X } from "lucide-react";
import { ProblemCard } from "./problem-card.tsx";
import { Button } from "./ui/button.tsx";

export function FlowBlockWarning({
  name,
  dismiss,
}: {
  name: string | undefined;
  dismiss: () => void;
}) {
  if (!name) return null;
  return (
    <div className="relative m-3 mb-0 shrink-0">
      <ProblemCard
        tone="attention"
        density="compact"
        label="Block missing from Flow"
        className="pr-12"
        title={`Block ‘${name}’ isn't in this Flow anymore`}
      >
        The link from T3 Code points to a Block that was removed or renamed since. Showing the
        current Flow instead.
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
