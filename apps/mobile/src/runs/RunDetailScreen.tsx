import { memo, useCallback, useState } from "react";
import { RUN_NUMBER_PREFIX, type RunDetail } from "@agent-easel/contracts";
import { SegmentedControl } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import ellipsis from "../assets/icons/ellipsis.svg";
import { Dimmed, ServerUnreachableBanner } from "../components/ServerUnreachableBanner.tsx";
import { RunNumber } from "../components/RunNumber.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import type { RunStack } from "../screens/run-routes.ts";
import { InputPanel, ProgressPanel, ResultPanel } from "./detail-panels.tsx";
import { OpenLink } from "./detail-parts.tsx";
import {
  DetailHeading,
  DetailPlaceholder,
  DetailShell,
  StaleNotice,
  backNavigation,
  unopenedText,
} from "./detail-shell.tsx";
import { runDetailMeta, runDetailPresentation } from "./detail-summary.ts";
import { startAgainDraft } from "./start-draft.ts";
import { refreshRunDetail } from "./native-run-detail.ts";
import type { RunDetailBundle } from "./run-detail.ts";
import { Spacing } from "../theme/tokens.ts";
import { dayAndTime } from "./time-labels.ts";
import { useMarkRunViewed } from "./use-mark-viewed.ts";
import { useRunDetail } from "./use-run-detail.ts";
import { useRunServerStatus } from "./use-run-server-status.ts";
import { useRuns } from "./use-runs.ts";

const ios = Platform.OS === "ios";

const SEGMENTS = [
  { id: "progress", label: "Progress" },
  { id: "result", label: "Result" },
  { id: "input", label: "Input" },
];

const REFRESH_ACTION = ios
  ? [{ id: "refresh", label: "Refresh now", sfSymbol: "arrow.clockwise" }]
  : [{ id: "refresh", label: "Refresh now", icon: ellipsis }];

const numberLabel = (number: number | null) =>
  number === null ? "Run" : `${RUN_NUMBER_PREFIX}${String(number)}`;

const RunDetailBody = memo(function RunDetailBody({
  bundle,
  error,
  projectTitle,
  onOpenSubflow,
  onStartAgain,
  canStartAgain,
}: {
  bundle: RunDetailBundle;
  error: string | null;
  projectTitle: string | null;
  onOpenSubflow: (invocationId: string) => void;
  onStartAgain: (run: RunDetail) => void;
  canStartAgain: boolean;
}) {
  const [tab, setTab] = useState("progress");
  const run = bundle.detail;
  const { status, needsInputLink } = runDetailPresentation(run);
  return (
    <>
      <DetailHeading
        leading={run.number === null ? undefined : <RunNumber number={run.number} />}
        trailing={<StatusBadge kind={status} />}
        title={run.title}
        meta={runDetailMeta(run, projectTitle)}
      />
      {error ? <StaleNotice error={error} /> : null}
      {needsInputLink ? <OpenLink label="Open in T3 Code ↗" url={needsInputLink} /> : null}
      <SegmentedControl segments={SEGMENTS} selectedId={tab} onSelect={setTab} />
      {tab === "progress" ? (
        <ProgressPanel
          bundle={bundle}
          scope={[]}
          empty="Nothing has happened in this Run yet."
          onOpenSubflow={(row) => onOpenSubflow(row.invocation.id)}
        />
      ) : null}
      {tab === "result" ? <ResultPanel run={run} /> : null}
      {tab === "input" ? (
        <InputPanel
          run={run}
          options={{ projectTitle, time: dayAndTime }}
          onStartAgain={() => onStartAgain(run)}
          canStartAgain={canStartAgain}
        />
      ) : null}
    </>
  );
});

const paramsOf = (params: unknown) =>
  (params as { readonly runId?: string } | undefined)?.runId ?? "";

export function RunDetailScreen() {
  const navigation = useNavigation<RunStack>();
  const runId = paramsOf(useRoute().params);
  const { bundle, error, fetchedAt } = useRunDetail(runId);
  const { unreachable, retry } = useRunServerStatus(runId);
  const { rows } = useRuns();
  useMarkRunViewed(runId);
  const projectTitle = rows.find((row) => row.id === runId)?.project.title ?? null;
  const openSubflow = useCallback(
    (invocationId: string) =>
      navigation.navigate("SubflowTimeline", { runId, scope: invocationId }),
    [navigation, runId],
  );
  const startAgain = useCallback(
    (run: RunDetail) => navigation.navigate("NewRun", { draft: startAgainDraft(run), again: true }),
    [navigation],
  );
  return (
    <DetailShell
      title={ios ? "Run" : numberLabel(bundle?.detail.number ?? null)}
      actions={REFRESH_ACTION}
      navigation={ios ? undefined : backNavigation}
      onAction={(id) => {
        if (id === backNavigation.id) navigation.goBack();
        if (id === "refresh") void refreshRunDetail(runId);
      }}
    >
      {unreachable ? <ServerUnreachableBanner fetchedAt={fetchedAt} onRetry={retry} /> : null}
      {bundle ? (
        <Dimmed dim={unreachable} gap={Spacing[3]}>
          <RunDetailBody
            bundle={bundle}
            error={error}
            projectTitle={projectTitle}
            onOpenSubflow={openSubflow}
            onStartAgain={startAgain}
            canStartAgain={!unreachable}
          />
        </Dimmed>
      ) : (
        <DetailPlaceholder text={unopenedText("Run", error, unreachable)} />
      )}
    </DetailShell>
  );
}
