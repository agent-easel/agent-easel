import { useState } from "react";
import type {
  FactoryProject,
  FlowDraft,
  TriggerDefinition,
  ValidationIssue,
} from "@agent-easel/contracts";
import { Workflow } from "lucide-react";
import { ApiError, errorMessage } from "../api.ts";
import { StatusBadge } from "../components/status-badge.tsx";
import { DefinitionImportControl } from "../components/definition-import-control.tsx";
import {
  OwnedRowMenu,
  StudioListBody,
  StudioListHeader,
  StudioListRow,
  editedLabel,
  studioListClass,
} from "../components/studio-list.tsx";
import { OwnerFilter, OwnerGroupSection } from "../components/studio-owner.tsx";
import { ChangeOwnerDialog, DuplicateFlowDialog } from "../components/studio-owner-dialogs.tsx";
import { RemoveFlowDialog } from "../components/studio-removal.tsx";
import {
  ownerGroups,
  useStudioOwners,
  useStudioRead,
  type OwnerGroup,
  type StudioDefinitions,
  type StudioOwner,
} from "../studio-definitions.ts";
import { useStudioNavigation } from "../settings-navigation.ts";
import { openImported } from "../definition-import.ts";
import { counted } from "@/lib/utils";

/** The row's readiness. A missing folder wins over the graph; a lost connection is not a row state. */
function flowReason(flow: FlowDraft, owner: StudioOwner) {
  if (owner.folderMissing) return owner.unavailable;
  return flow.readiness.ready ? null : (flow.readiness.issues[0]?.message ?? null);
}

type FlowDialog =
  | { readonly kind: "owner"; readonly flow: FlowDraft }
  | { readonly kind: "duplicate"; readonly flow: FlowDraft; readonly target: string | null }
  | { readonly kind: "remove"; readonly flow: FlowDraft };

export function FlowList({
  definitions,
  onCreate,
}: {
  definitions: StudioDefinitions;
  onCreate: () => void;
}) {
  const openStudio = useStudioNavigation();
  const flows = useStudioRead(definitions, "flows");
  const triggers = useStudioRead(definitions, "triggers").value;
  const { projects, filter, setFilter } = useStudioOwners(definitions);
  const items = flows.value;
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<FlowDialog | null>(null);
  const matching =
    items?.filter((flow) =>
      flow.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ) ?? null;
  const groups = matching && ownerGroups(matching, projects, filter);
  const loaded = items !== null;
  const noMatch = loaded && items.length > 0 && groups?.length === 0;
  return (
    <main className={studioListClass}>
      <StudioListHeader
        title="Flows"
        count={loaded ? items.length : null}
        query={query}
        onQueryChange={setQuery}
        onCreate={onCreate}
        createLabel="New Flow"
        importer={
          <DefinitionImportControl
            projects={projects}
            onImported={(result) => void openImported(result, definitions, openStudio)}
          />
        }
        filter={<OwnerFilter filter={filter} projects={projects} onChange={setFilter} />}
      />
      <StudioListBody
        error={Boolean(flows.error)}
        loaded={loaded}
        noMatch={noMatch}
        empty={Boolean(groups && groups.length === 0)}
        errorText="Couldn’t load Flows."
        loadingText="Loading Flows…"
        noMatchText="No matching Flows"
        emptyIcon={Workflow}
        emptyTitle="No Flows yet"
      >
        <FlowGroups
          groups={groups ?? []}
          onChangeOwner={(flow) => setDialog({ kind: "owner", flow })}
          onRemove={(flow) => setDialog({ kind: "remove", flow })}
        />
      </StudioListBody>
      <FlowListDialogs
        dialog={dialog}
        definitions={definitions}
        projects={projects}
        triggers={triggers ?? []}
        onClose={() => setDialog(null)}
        onDuplicate={(flow, target) => setDialog({ kind: "duplicate", flow, target })}
      />
    </main>
  );
}

function FlowGroups({
  groups,
  onChangeOwner,
  onRemove,
}: {
  groups: readonly OwnerGroup<FlowDraft>[];
  onChangeOwner: (flow: FlowDraft) => void;
  onRemove: (flow: FlowDraft) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {groups.map(({ owner, items }) => (
        <OwnerGroupSection
          key={owner.projectId ?? "global"}
          owner={owner}
          count={counted(items.length, "Flow")}
        >
          {items.map((flow) => (
            <FlowRow
              key={flow.id}
              flow={flow}
              owner={owner}
              onChangeOwner={() => onChangeOwner(flow)}
              onRemove={() => onRemove(flow)}
            />
          ))}
        </OwnerGroupSection>
      ))}
    </div>
  );
}

function FlowRow({
  flow,
  owner,
  onChangeOwner,
  onRemove,
}: {
  flow: FlowDraft;
  owner: StudioOwner;
  onChangeOwner: () => void;
  onRemove: () => void;
}) {
  const reason = owner.gone ? null : flowReason(flow, owner);
  const blocks = flow.graph.blocks.length;
  return (
    <StudioListRow
      icon={Workflow}
      name={flow.name}
      meta={`${counted(blocks, "block")} · Revision ${flow.revision}`}
      reason={reason}
      badge={
        owner.gone ? undefined : reason === null ? (
          <StatusBadge kind="success">Ready</StatusBadge>
        ) : (
          <StatusBadge kind="error">Not ready</StatusBadge>
        )
      }
      trailing={
        <span className="shrink-0 text-2xs text-subtle-foreground">
          {editedLabel(flow.updatedAt)}
        </span>
      }
      menu={
        <OwnedRowMenu
          kind="Flow"
          name={flow.name}
          onChangeOwner={onChangeOwner}
          onRemove={onRemove}
        />
      }
      selection={owner.gone ? undefined : { tab: "flows", flowId: flow.id }}
      chevron={!owner.gone}
    />
  );
}

function FlowListDialogs({
  dialog,
  definitions,
  projects,
  triggers,
  onClose,
  onDuplicate,
}: {
  dialog: FlowDialog | null;
  definitions: StudioDefinitions;
  projects: readonly FactoryProject[];
  triggers: readonly TriggerDefinition[];
  onClose: () => void;
  onDuplicate: (flow: FlowDraft, target: string | null) => void;
}) {
  const openStudio = useStudioNavigation();
  if (!dialog) return null;
  const subject = { id: dialog.flow.id, name: dialog.flow.name, projectId: dialog.flow.projectId };
  if (dialog.kind === "owner")
    return (
      <ChangeOwnerDialog
        kind="Flow"
        subject={subject}
        definitions={definitions}
        onClose={onClose}
        onChanged={onClose}
        onDuplicateInstead={(target) => onDuplicate(dialog.flow, target)}
      />
    );
  if (dialog.kind === "duplicate")
    return (
      <DuplicateFlowDialog
        source={subject}
        revision={dialog.flow.revision}
        dirty={false}
        definitions={definitions}
        initialTarget={dialog.target}
        onClose={onClose}
        onDuplicated={(flow) => {
          onClose();
          void openStudio({ tab: "flows", flowId: flow.id });
        }}
      />
    );
  return (
    <FlowRemoveFromList
      flow={dialog.flow}
      projects={projects}
      triggers={triggers}
      definitions={definitions}
      onClose={onClose}
    />
  );
}

function FlowRemoveFromList({
  flow,
  projects,
  triggers,
  definitions,
  onClose,
}: {
  flow: FlowDraft;
  projects: readonly FactoryProject[];
  triggers: readonly TriggerDefinition[];
  definitions: StudioDefinitions;
  onClose: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [issues, setIssues] = useState<readonly ValidationIssue[]>([]);
  const [error, setError] = useState("");
  async function confirm() {
    setRemoving(true);
    setError("");
    try {
      await definitions.removeFlow(flow.id);
      onClose();
    } catch (cause) {
      setIssues(cause instanceof ApiError ? cause.detail.issues : []);
      setError(errorMessage(cause, "AgentEasel could not remove this Flow."));
      setRemoving(false);
    }
  }
  return (
    <RemoveFlowDialog
      open
      flowId={flow.id}
      name={flow.name}
      triggers={triggers}
      projects={projects}
      dirty={false}
      removing={removing}
      error={error}
      issues={issues}
      onClose={onClose}
      onConfirm={() => void confirm()}
    />
  );
}
