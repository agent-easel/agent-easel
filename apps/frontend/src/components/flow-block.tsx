import type { ReactNode } from "react";
import { TextCursorInput } from "lucide-react";
import type { ConditionRule, FlowBlock } from "@agent-easel/contracts";
import { cn } from "@/lib/utils";
import { BLOCK_KINDS } from "../block-kind.ts";
import { ruleSummary } from "../condition-checks.ts";

const KIND_ICON_COLORS: Record<FlowBlock["kind"], string> = {
  agent: "text-link",
  human: "text-muted-foreground",
  wait: "text-muted-foreground",
  join: "text-brand-cyan",
  continuation: "text-brand-cyan",
  condition: "text-muted-foreground",
  subflow: "text-muted-foreground",
  notification: "text-muted-foreground",
};

export function conditionRoutes(block: FlowBlock, names: Parameters<typeof ruleSummary>[1]) {
  const rules = new Map<string, ConditionRule>();
  if (block.kind === "condition")
    for (const rule of block.rules) if (!rules.has(rule.id)) rules.set(rule.id, rule);
  return (exitId: string) => {
    const rule = rules.get(exitId);
    return rule ? ruleSummary(rule, names) : "when no rule matches";
  };
}

export function ConditionRoute({ children, className }: { children: string; className?: string }) {
  return (
    <span
      className={cn(
        "min-w-16 flex-1 basis-0 truncate text-2xs tracking-label text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** The content of an authoring block's header and title rows: kind, name and what it runs. */
export function blockIdentity({
  kind,
  name,
  label,
  value,
  valueClassName = "text-emphasis-foreground",
  trailing,
}: {
  kind: FlowBlock["kind"];
  name: string;
  label: string;
  value: string;
  valueClassName?: string;
  trailing?: ReactNode;
}) {
  const { Icon, label: kindLabel } = BLOCK_KINDS[kind];
  return {
    header: (
      <span className="flex flex-1 items-center gap-1.5 pt-1.5 pr-2 pl-3">
        <Icon aria-hidden className={cn("size-3", KIND_ICON_COLORS[kind])} />
        <span className="text-2xs font-semibold tracking-section text-muted-foreground">
          {kindLabel}
        </span>
        <span className="flex-1" />
        {trailing}
      </span>
    ),
    title: (
      <span className="flex flex-1 flex-col gap-1 px-3 pt-0.5">
        <span className="truncate text-sm font-semibold text-foreground">{name}</span>
        <span className="flex min-w-0 gap-1.5 text-2xs tracking-label">
          {label && <span className="text-muted-foreground">{label}</span>}
          <span className={cn("truncate", valueClassName)}>{value}</span>
        </span>
      </span>
    ),
  };
}

export function IdentityRows({
  rows,
  header,
  title,
}: {
  rows: { readonly header: number; readonly title: number };
  header: ReactNode;
  title: ReactNode;
}) {
  return (
    <>
      <span className="flex flex-col" style={{ height: rows.header }}>
        {header}
      </span>
      <span className="flex flex-col" style={{ height: rows.title }}>
        {title}
      </span>
    </>
  );
}

/** The content of the Flow input block's header and title rows on either canvas. */
export function flowInputIdentity(trailing: ReactNode, subtitle = "Run prompt") {
  return {
    header: (
      <span className="flex flex-1 items-center gap-1.5 pt-1.5 pr-2 pl-3">
        <TextCursorInput aria-hidden className="size-3 text-link" />
        <span className="text-2xs font-semibold tracking-section text-muted-foreground">
          FLOW INPUT
        </span>
        <span className="flex-1" />
        {trailing}
      </span>
    ),
    title: (
      <span className="flex flex-1 flex-col gap-1 px-3 pt-0.5">
        <span className="truncate text-sm font-semibold text-foreground">Flow input</span>
        <span className="truncate text-2xs tracking-label text-muted-foreground">{subtitle}</span>
      </span>
    ),
  };
}
