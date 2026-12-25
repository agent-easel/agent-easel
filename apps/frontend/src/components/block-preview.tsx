import type { CSSProperties } from "react";
import type { FlowBlock } from "@agent-easel/contracts";
import { cn } from "@/lib/utils";
import { AUTHORING_DIMENSIONS } from "@agent-easel/flow-layout";
import { finishIdentity } from "./finish-block.tsx";
import { blockIdentity, IdentityRows } from "./flow-block.tsx";
import { BLOCK_KINDS } from "../block-kind.ts";

export function BlockPreview({
  kind,
  name,
  label,
  value,
  className,
  style,
}: {
  kind: FlowBlock["kind"];
  name: string;
  label: string;
  value: string;
  className?: string;
  style?: CSSProperties;
}) {
  const rows = AUTHORING_DIMENSIONS.block;
  const identity = blockIdentity({ kind, name, label, value });
  return (
    <div
      aria-hidden
      className={cn(
        "rounded-lg bg-card",
        BLOCK_KINDS[kind].dashedFrame && "border-dashed border-border-strong",
        className,
      )}
      style={{ ...style, width: rows.width, borderWidth: rows.border }}
    >
      <IdentityRows rows={rows} header={identity.header} title={identity.title} />
    </div>
  );
}

const NO_UNCONNECTED_ENDINGS: ReadonlySet<string> = new Set();

export function FinishPreview({ className, style }: { className?: string; style?: CSSProperties }) {
  const rows = AUTHORING_DIMENSIONS.block;
  const identity = finishIdentity({ kind: "authoring", unconnected: NO_UNCONNECTED_ENDINGS }, 0);
  return (
    <div
      aria-hidden
      className={cn("rounded-lg bg-card", className)}
      style={{ ...style, width: rows.width, borderWidth: rows.border }}
    >
      <IdentityRows
        rows={{ header: rows.header, title: AUTHORING_DIMENSIONS.finish.title }}
        header={identity.header}
        title={identity.title}
      />
    </div>
  );
}
