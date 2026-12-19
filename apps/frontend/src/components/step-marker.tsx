import type { StepMarker } from "../step-marker.ts";
import { cn } from "@/lib/utils";

const OUTER: Record<StepMarker, string> = {
  finished: "size-1.5 bg-success",
  notReached: "size-1 bg-subtle-foreground/55",
  working: "size-2 border-[1.75px] border-status-working",
  waiting: "size-1.5 border-[1.5px] border-status-waiting",
  stopped: "size-1.5 rounded-[1px] bg-status-stopped",
  joinWaiting: "size-1.5 border border-dashed border-muted-foreground",
  needsInput: "grid size-[9px] place-items-center border-[1.5px]",
  problem: "grid size-[9px] place-items-center",
  endOpen: "size-1.5 border border-subtle-foreground",
  endSettledManually: "size-1.5 border border-dashed border-subtle-foreground",
  endReached: "grid size-2 place-items-center border border-success",
};

const INNER: Partial<Record<StepMarker, string>> = {
  needsInput: "size-[5px]",
  problem: "size-[3px] bg-sidebar",
  endReached: "size-1 bg-success",
};

const ATTENTION_TONE = {
  needsInput: {
    owned: { outer: "border-attention/40", inner: "bg-attention" },
    other: { outer: "border-muted-foreground/40", inner: "bg-muted-foreground" },
  },
  problem: {
    owned: { outer: "bg-destructive", inner: "" },
    other: { outer: "bg-muted-foreground", inner: "" },
  },
} as const;

export function StepMarkerDot({
  marker,
  owned = false,
  muted = false,
  pulse = false,
}: {
  marker: StepMarker;
  owned?: boolean;
  muted?: boolean;
  pulse?: boolean;
}) {
  const tone =
    marker === "needsInput" || marker === "problem"
      ? ATTENTION_TONE[marker][owned ? "owned" : "other"]
      : null;
  const attention = tone !== null && owned;
  const inner = INNER[marker];
  return (
    <span
      data-step-marker={marker}
      data-step-attention={attention || undefined}
      className={cn(
        "box-border shrink-0 rounded-full",
        OUTER[marker],
        tone?.outer,
        muted && !attention && "opacity-55",
        marker === "working" && pulse && "motion-safe:animate-pulse",
      )}
    >
      {inner && <span className={cn("rounded-full", inner, tone?.inner)} />}
    </span>
  );
}
