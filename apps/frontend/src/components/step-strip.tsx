import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { stepStrip } from "../step-strip.ts";
import { foldStepStrip, markerCapacity } from "../step-strip-overflow.ts";
import type { StepLabelRun } from "../step-label.ts";
import { StepMarkerDot } from "./step-marker.tsx";
import { cn } from "@/lib/utils";

const labelTone = {
  default: "text-subtle-foreground",
  success: "text-success",
} as const;

const overflowTone = {
  ...labelTone,
  attention: "text-attention",
  error: "text-destructive",
  working: "text-status-working",
  waiting: "text-status-waiting",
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
  const ref = useRef<HTMLSpanElement>(null);
  const [capacity, setCapacity] = useState(Infinity);
  const hasMarkers = markers.length > 0;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setCapacity(Math.floor(node.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMarkers]);
  if (markers.length === 0) return null;
  const shown = foldStepStrip(markers, markerCapacity(capacity, label !== null));
  return (
    <span
      aria-hidden
      data-step-strip
      className={cn("@container/step-strip -my-px h-3 min-w-0", className)}
    >
      <span ref={ref} className="flex h-3 w-[100cqw] min-w-0 items-center gap-1.5">
        <span className="flex shrink-0 items-center gap-0.5">
          {shown.map((item, index) => (
            <Fragment
              key={
                "marker" in item
                  ? `${item.marker.startsWith("end") ? "ending" : "step"}:${item.key}`
                  : `overflow:${item.key}`
              }
            >
              {index > 0 && <span className="h-px w-0.5 shrink-0 bg-subtle-foreground/40" />}
              {"marker" in item ? (
                <StepMarkerDot
                  marker={item.marker}
                  owned={item.owned}
                  muted={muted}
                  pulse={pulse}
                />
              ) : (
                <span
                  data-step-overflow={item.active ? "active" : "passive"}
                  data-step-overflow-tone={item.tone}
                  className={cn(
                    "box-border shrink-0 rounded-[4px] bg-muted px-[3px] text-center text-step-chip font-medium whitespace-nowrap",
                    overflowTone[item.tone],
                    muted && item.tone !== "attention" && item.tone !== "error" && "opacity-55",
                  )}
                  style={{ width: item.width }}
                >
                  +{item.count}
                  {item.active ? " active" : ""}
                </span>
              )}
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
    </span>
  );
}
