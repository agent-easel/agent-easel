import { useMemo } from "react";
import type { ProgressSubflow } from "@agent-easel/domain-validation";
import { Platform } from "nitro-ui-core";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { Text } from "nitro-ui-renderer";
import { Dimmed, ServerUnreachableBanner } from "../components/ServerUnreachableBanner.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import type { RunStack } from "../screens/run-routes.ts";
import { Color, Spacing } from "../theme/tokens.ts";
import { ProgressPanel } from "./detail-panels.tsx";
import {
  DetailHeading,
  DetailPlaceholder,
  DetailShell,
  StaleNotice,
  backNavigation,
  unopenedText,
} from "./detail-shell.tsx";
import { runScope, type RunDetailBundle } from "./run-detail.ts";
import { subflowVisitMeta, subflowVisitStatus } from "./subflow-view.ts";
import { useRunDetail } from "./use-run-detail.ts";
import { useRunServerStatus } from "./use-run-server-status.ts";

const ios = Platform.OS === "ios";

interface ScopeParams {
  readonly runId?: string;
  readonly scope?: string;
}

const paramsOf = (params: unknown): ScopeParams => (params as ScopeParams | undefined) ?? {};

const scopeOf = (joined: string) => (joined === "" ? [] : joined.split("/"));

const scopeRun = (bundle: RunDetailBundle, scope: readonly string[]) => {
  try {
    return runScope(bundle, scope);
  } catch {
    return null;
  }
};

function SubflowBody({
  bundle,
  error,
  scope,
  onOpenSubflow,
}: {
  bundle: RunDetailBundle;
  error: string | null;
  scope: readonly string[];
  onOpenSubflow: (invocationId: string) => void;
}) {
  const run = scopeRun(bundle, scope);
  const visit = bundle.invocations.get(scope[scope.length - 1] ?? "");
  if (!run || !visit) {
    return <DetailPlaceholder text="This visit is no longer in this Run." />;
  }
  return (
    <>
      <DetailHeading
        leading={
          <Text fontSize={11} lineHeight={14} fontWeight="semibold" color={Color.subtleForeground}>
            SUBFLOW
          </Text>
        }
        trailing={<StatusBadge kind={subflowVisitStatus(visit.state)} />}
        title={run.definitions.flow.name}
        meta={subflowVisitMeta(visit.number, visit.arrivedAt, visit.completedAt)}
      />
      {error ? <StaleNotice error={error} /> : null}
      <ProgressPanel
        bundle={bundle}
        scope={scope}
        empty={
          visit.state === "queued"
            ? "This visit has not started yet."
            : "Nothing has happened in this visit yet."
        }
        onOpenSubflow={(row: ProgressSubflow) => onOpenSubflow(row.invocation.id)}
      />
    </>
  );
}

export function SubflowTimelineScreen() {
  const navigation = useNavigation<RunStack>();
  const { runId = "", scope: joined = "" } = paramsOf(useRoute().params);
  const scope = useMemo(() => scopeOf(joined), [joined]);
  const { bundle, error, fetchedAt } = useRunDetail(runId, scope);
  const { unreachable, retry } = useRunServerStatus(runId);
  return (
    <DetailShell
      title={ios ? (bundle?.detail.definitions.flow.name ?? "Subflow") : "Subflow"}
      navigation={ios ? undefined : backNavigation}
      onAction={() => navigation.goBack()}
    >
      {unreachable ? <ServerUnreachableBanner fetchedAt={fetchedAt} onRetry={retry} /> : null}
      {bundle ? (
        <Dimmed dim={unreachable} gap={Spacing[3]}>
          <SubflowBody
            bundle={bundle}
            error={error}
            scope={scope}
            onOpenSubflow={(invocationId) =>
              navigation.navigate("SubflowTimeline", {
                runId,
                scope: [...scope, invocationId].join("/"),
              })
            }
          />
        </Dimmed>
      ) : (
        <DetailPlaceholder text={unopenedText("Subflow", error, unreachable)} />
      )}
    </DetailShell>
  );
}
