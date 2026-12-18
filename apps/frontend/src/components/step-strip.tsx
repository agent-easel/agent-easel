import { Fragment } from "react";
import type { RunStepSummary } from "@agent-easel/contracts";
import { stepStrip, type StepMarker } from "../step-strip.ts";
import { cn } from "@/lib/utils";

const markerClass: Record<StepMarker, string> = {
  finished: "size-1.5 bg-success",
  notReached: "size-1 bg-subtle-foreground/55",
  working: "size-2 border-[1.75px] border-status-working",
  endOpen: "size-1.5 border border-subtle-foreground",
  endReached: "grid size-2 place-items-center border border-success",
};

export function StepStrip({ steps, className }: { steps: RunStepSummary; className?: string }) {
  const { markers, label } = stepStrip(steps);
  if (markers.length === 0) return null;
  return (
    <span
      aria-hidden
      data-step-strip
      className={cn("-my-px flex h-3 min-w-0 items-center gap-1.5", className)}
    >
      <span className="flex shrink-0 items-center gap-0.5">
        {markers.map(({ key, marker }, index) => (
          <Fragment key={key}>
            {index > 0 && <span className="h-px w-0.5 shrink-0 bg-subtle-foreground/40" />}
            <span
              data-step-marker={marker}
              className={cn("box-border shrink-0 rounded-full", markerClass[marker])}
            >
              {marker === "endReached" && <span className="size-1 rounded-full bg-success" />}
            </span>
          </Fragment>
        ))}
      </span>
      {label && (
        <span className="min-w-0 truncate text-2xs leading-3 text-subtle-foreground">{label}</span>
      )}
    </span>
  );
}
