import { Fragment } from "react";
import { stepStrip } from "../step-strip.ts";
import type { StepLabelRun } from "../step-label.ts";
import { StepMarkerDot } from "./step-marker.tsx";
import { cn } from "@/lib/utils";

const labelTone = {
  default: "text-subtle-foreground",
  attention: "text-attention",
  error: "text-destructive",
  success: "text-success",
} as const;

export function StepStrip({
  run,
  muted = false,
  pulse = false,
  className,
}: {
  run: StepLabelRun;
  muted?: boolean;
  pulse?: boolean;
  className?: string;
}) {
  const { markers, label } = stepStrip(run);
  if (markers.length === 0) return null;
  return (
    <span
      aria-hidden
      data-step-strip
      className={cn("-my-px flex h-3 min-w-0 items-center gap-1.5", className)}
    >
      <span className="flex shrink-0 items-center gap-0.5">
        {markers.map(({ key, marker, owned }, index) => (
          <Fragment key={key}>
            {index > 0 && <span className="h-px w-0.5 shrink-0 bg-subtle-foreground/40" />}
            <StepMarkerDot marker={marker} owned={owned} muted={muted} pulse={pulse} />
          </Fragment>
        ))}
      </span>
      {label && (
        <span
          data-step-label={label.tone}
          className={cn("min-w-0 truncate text-2xs leading-3", labelTone[label.tone])}
        >
          {label.text}
        </span>
      )}
    </span>
  );
}
