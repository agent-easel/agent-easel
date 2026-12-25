import type { ReactNode } from "react";
import type { ValidationIssue } from "@agent-easel/contracts";
import { Label } from "@/components/ui/label";
import { issueTag } from "./flow-readiness.tsx";
import { ProblemCard } from "./problem-card.tsx";
import { StatusBadge } from "./status-badge.tsx";

export function InspectorField({
  id,
  label,
  problem,
  children,
  after,
}: {
  id: string;
  label: string;
  problem?: ValidationIssue | undefined;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex min-h-5 items-center gap-2">
        <Label htmlFor={id} className="text-label font-normal tracking-label text-muted-foreground">
          {label}
        </Label>
        {problem && (
          <StatusBadge kind="error" className="ml-auto">
            {issueTag(problem)}
          </StatusBadge>
        )}
      </div>
      {children}
      {problem && (
        <ProblemCard
          id={`${id}-problem`}
          tone="error"
          density="compact"
          title={
            problem.code === "block_name_required"
              ? "Enter a name for this Block."
              : problem.message
          }
        />
      )}
      {after}
    </div>
  );
}
