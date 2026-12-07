import { useState } from "react";
import { RUN_NUMBER_PREFIX } from "@agent-easel/contracts";
import { SegmentedControl } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import ellipsis from "../assets/icons/ellipsis.svg";
import { RunNumber } from "../components/RunNumber.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import type { RunStack } from "../screens/run-routes.ts";
import { InputPanel, ProgressPanel, ResultPanel } from "./detail-panels.tsx";
import {
  DetailHeading,
  DetailPlaceholder,
  DetailShell,
  StaleNotice,
  backNavigation,
} from "./detail-shell.tsx";
import { runDetailMeta, runDetailStatus } from "./detail-summary.ts";
import { startAgainDraft } from "./start-draft.ts";
import { refreshRunDetail } from "./native-run-detail.ts";
import type { RunDetailBundle } from "./run-detail.ts";
import { dayAndTime } from "./time-labels.ts";
import { useMarkRunViewed } from "./use-mark-viewed.ts";
import { useRunDetail } from "./use-run-detail.ts";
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

function RunDetailBody({
  bundle,
  error,
  projectTitle,
  onOpenSubflow,
  onStartAgain,
}: {
  bundle: RunDetailBundle;
  error: string | null;
  projectTitle: string | null;
  onOpenSubflow: (invocationId: string) => void;
  onStartAgain: () => void;
}) {
  const [tab, setTab] = useState("progress");
  const run = bundle.detail;
  return (
    <>
      <DetailHeading
        leading={run.number === null ? undefined : <RunNumber number={run.number} />}
        trailing={<StatusBadge kind={runDetailStatus(run)} />}
        title={run.title}
        meta={runDetailMeta(run, projectTitle)}
      />
      {error ? <StaleNotice error={error} /> : null}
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
          onStartAgain={onStartAgain}
        />
      ) : null}
    </>
  );
}

const paramsOf = (params: unknown) =>
  (params as { readonly runId?: string } | undefined)?.runId ?? "";

export function RunDetailScreen() {
  const navigation = useNavigation<RunStack>();
  const runId = paramsOf(useRoute().params);
  const { bundle, error } = useRunDetail(runId);
  const { rows } = useRuns();
  useMarkRunViewed(runId);
  const projectTitle = rows.find((row) => row.id === runId)?.project.title ?? null;
  return (
    <DetailShell
      title={ios ? "Run" : numberLabel(bundle?.detail.number ?? null)}
      actions={REFRESH_ACTION}
      navigation={ios ? undefined : backNavigation}
      onAction={() => void refreshRunDetail(runId)}
    >
      {bundle ? (
        <RunDetailBody
          bundle={bundle}
          error={error}
          projectTitle={projectTitle}
          onOpenSubflow={(invocationId) =>
            navigation.navigate("SubflowTimeline", { runId, scope: invocationId })
          }
          onStartAgain={() =>
            navigation.navigate("NewRun", {
              draft: startAgainDraft(bundle.detail),
              again: true,
            })
          }
        />
      ) : (
        <DetailPlaceholder text={error ? `Could not open this Run: ${error}` : "Loading Run…"} />
      )}
    </DetailShell>
  );
}
