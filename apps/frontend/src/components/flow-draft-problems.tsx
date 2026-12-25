import { StudioRemovedDraft } from "./studio-removed-draft.tsx";
import { MutationGate } from "@/client-gate";
import { useState } from "react";
import type { AgentDefinition, FactoryProject, FlowDraft } from "@agent-easel/contracts";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { comparedFlowLines } from "../flow-revision-content.ts";
import { RevisionComparison } from "./revision-comparison.tsx";
import { IssueLink, type IssueSelect } from "./flow-readiness.tsx";
import { TextLink } from "@/components/ui/text-link";
import { ProblemCard } from "./problem-card.tsx";
import type { FlowContent, FlowDraftModel, FlowDraftSnapshot } from "../flow-draft.ts";
import type { RevisionConflict } from "../revisioned-draft.ts";
import type { StudioOwner } from "../studio-definitions.ts";
import { OwnerChangeNotice } from "./studio-owner.tsx";

function SaveProblem({ state, onSelect }: { state: FlowDraftSnapshot; onSelect: IssueSelect }) {
  const unknown = state.saveOutcome === "unknown";
  return (
    <ProblemCard
      tone={unknown ? "attention" : "error"}
      density="compact"
      icon={unknown ? TriangleAlert : CircleAlert}
      title={unknown ? "Save outcome unknown" : state.error}
    >
      {unknown && state.error}
      {state.issues.map((issue, i) => (
        <IssueLink key={i} issue={issue} graph={state.content.graph} onSelect={onSelect}>
          {issue.message}
        </IssueLink>
      ))}
    </ProblemCard>
  );
}

function OwnerGoneNotice({
  owner,
  onChangeOwner,
}: {
  owner: StudioOwner;
  onChangeOwner: () => void;
}) {
  return (
    <ProblemCard
      tone="attention"
      density="compact"
      icon={TriangleAlert}
      title={`${owner.title} is no longer in T3 Code`}
      action={
        <MutationGate>
          <TextLink onClick={onChangeOwner}>Change owner…</TextLink>
        </MutationGate>
      }
    >
      This Flow can’t be edited or started. Move it to another owner or remove it.
    </ProblemCard>
  );
}

export function FlowDraftProblems({
  draft,
  state,
  owner,
  projects,
  agents,
  flows,
  onSelect,
  onChangeOwner,
}: {
  draft: FlowDraftModel;
  state: FlowDraftSnapshot;
  owner: StudioOwner;
  projects: readonly FactoryProject[];
  agents: readonly AgentDefinition[];
  flows: readonly FlowDraft[];
  onSelect: IssueSelect;
  onChangeOwner: () => void;
}) {
  const live = !state.removed;
  const cards = [
    owner.gone && <OwnerGoneNotice key="gone" owner={owner} onChangeOwner={onChangeOwner} />,
    state.removed && (
      <StudioRemovedDraft key="removed" kind="Flow" json={JSON.stringify(state.content, null, 2)} />
    ),
    live && state.ownerChange.status !== "none" && (
      <OwnerChangeNotice
        key="owner"
        kind="Flow"
        change={state.ownerChange}
        projects={projects}
        onAcknowledge={draft.acknowledgeOwner}
      />
    ),
    live && state.error && <SaveProblem key="error" state={state} onSelect={onSelect} />,
    live && state.conflict.status !== "none" && (
      <ConflictNotice
        key="conflict"
        local={state.content}
        agents={agents}
        flows={flows}
        conflict={state.conflict}
        onCompare={draft.compareLatest}
        onTakeLatest={draft.takeLatest}
        onKeepLocal={draft.keepLocal}
      />
    ),
  ].filter(Boolean);
  if (!cards.length) return null;
  return <div className="grid shrink-0 gap-2 border-b p-4">{cards}</div>;
}

type FlowRevisionConflict = Exclude<RevisionConflict<FlowDraft>, { status: "none" }>;

function newerRevision(conflict: FlowRevisionConflict) {
  if (conflict.status === "compared") return conflict.latest.revision;
  return conflict.status === "detected" ? conflict.revision : null;
}

function ConflictNotice({
  local,
  agents,
  flows,
  conflict,
  onCompare,
  onTakeLatest,
  onKeepLocal,
}: {
  local: FlowContent;
  agents: readonly AgentDefinition[];
  flows: readonly FlowDraft[];
  conflict: FlowRevisionConflict;
  onCompare: () => void;
  onTakeLatest: (revision: number) => void;
  onKeepLocal: (revision: number) => void;
}) {
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const latest = conflict.status === "compared" ? conflict.latest : null;
  const revision = newerRevision(conflict);
  const lines = (content: FlowContent) =>
    comparedFlowLines(content, agents, new Map(flows.map((flow) => [flow.id, flow])));
  return (
    <>
      <ProblemCard
        tone="attention"
        density="compact"
        icon={TriangleAlert}
        title={
          revision === null
            ? "A newer revision was saved elsewhere"
            : `Revision ${revision} was saved elsewhere`
        }
        action={
          <TextLink
            onClick={() => {
              setComparisonOpen(true);
              onCompare();
            }}
          >
            Compare latest revision
          </TextLink>
        }
      >
        Your changes are kept. Compare them with the latest revision before you save.
      </ProblemCard>
      {comparisonOpen && latest && (
        <Dialog open onOpenChange={(open) => !open && setComparisonOpen(false)}>
          <DialogContent
            title={`Compare with revision ${latest.revision}`}
            size="wide"
            actions={
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    onKeepLocal(latest.revision);
                    setComparisonOpen(false);
                  }}
                >
                  Keep my edits
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => {
                    onTakeLatest(latest.revision);
                    setComparisonOpen(false);
                  }}
                >
                  Load revision {latest.revision}
                </Button>
              </>
            }
          >
            <RevisionComparison
              mine={lines(local)}
              theirs={lines(latest)}
              revision={latest.revision}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
