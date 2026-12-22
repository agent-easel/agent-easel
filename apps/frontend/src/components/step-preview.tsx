import type { StepLabelRun } from "../step-label.ts";
import type { StepMarker } from "../step-marker.ts";
import { stepPreview } from "../step-preview.ts";
import { StepMarkerDot } from "./step-marker.tsx";
import { cn } from "@/lib/utils";

const STATE_TONE: Partial<Record<StepMarker, string>> = {
  working: "text-status-working",
  needsInput: "text-attention",
  problem: "text-destructive",
};

export function StepPreviewList({ run, spin }: { run: StepLabelRun; spin: boolean }) {
  const { entries, more } = stepPreview(run);
  if (entries.length === 0) return null;
  return (
    <section data-step-preview className="flex min-w-0 flex-col gap-1.5 border-t pt-3">
      <h3 className="text-2xs font-medium tracking-wider text-muted-foreground uppercase">Steps</h3>
      <ul className="flex min-w-0 flex-col gap-1.5">
        {entries.map(({ key, marker, owned, name, state }) => (
          <li key={key} className="flex min-w-0 items-start gap-2">
            <span aria-hidden className="flex h-5 w-2.5 shrink-0 items-center justify-center">
              <StepMarkerDot marker={marker} owned={owned} spin={spin} />
            </span>
            <span className="min-w-0 flex-1 break-words">{name}</span>
            <span
              data-step-preview-state={marker}
              className={cn(
                "shrink-0 text-right text-muted-foreground",
                (owned || marker === "working") && STATE_TONE[marker],
              )}
            >
              {state}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-2xs text-muted-foreground">+{more} more</p>}
    </section>
  );
}
