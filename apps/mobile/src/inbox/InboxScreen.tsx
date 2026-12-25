import { useMemo } from "react";
import type { ScreenHeaderAction } from "app-platformchrome";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { View } from "nitro-ui-renderer";
import { RunListCard } from "../components/RunRow.tsx";
import { RunListScreen } from "../components/RunListScreen.tsx";
import { SectionHeading } from "../components/SectionHeading.tsx";
import { groupInboxRuns } from "../runs/inbox-groups.ts";
import { startAvailableActions } from "../runs/start-availability.ts";
import { useRunRows } from "../runs/use-run-rows.ts";
import { Spacing } from "../theme/tokens.ts";
import { useLastViewed } from "./use-last-viewed.ts";

export function InboxScreen({ actions }: { actions: ScreenHeaderAction[] }) {
  const { rows, error, now, openRun, onAction, newRun, server } = useRunRows();
  const viewed = useLastViewed();
  const { needsYou, working, newResults } = useMemo(
    () => groupInboxRuns(rows, { now, lastViewedAt: (runId) => viewed.at.get(runId) }),
    [rows, viewed, now],
  );
  const available = useMemo(
    () => startAvailableActions(actions, !server.unreachable) as ScreenHeaderAction[],
    [actions, server.unreachable],
  );
  const beforeResults = needsYou.length + working.length;
  const total = beforeResults + newResults.length;
  return (
    <RunListScreen
      title="Inbox"
      actions={available}
      error={error}
      onAction={onAction}
      newRun={newRun}
      server={server}
      empty={total === 0 ? "You’re all caught up" : null}
      gap={Spacing[5]}
      total={total}
    >
      {(mounted) => (
        <>
          <InboxGroup
            title="Needs you"
            runs={needsYou}
            mounted={mounted}
            now={now}
            openRun={openRun}
          />
          <InboxGroup
            title="Working"
            runs={working}
            mounted={mounted - needsYou.length}
            now={now}
            openRun={openRun}
          />
          <InboxGroup
            title="New results"
            runs={newResults}
            mounted={mounted - beforeResults}
            now={now}
            openRun={openRun}
          />
        </>
      )}
    </RunListScreen>
  );
}

function InboxGroup({
  title,
  runs,
  mounted,
  now,
  openRun,
}: {
  title: string;
  runs: readonly RunNavigationEntry[];
  mounted: number;
  now: string;
  openRun: (runId: string) => void;
}) {
  if (runs.length === 0 || mounted <= 0) return null;
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
      <SectionHeading label={`${title} · ${String(runs.length)}`} />
      <RunListCard runs={runs.slice(0, mounted)} now={now} openRun={openRun} />
    </View>
  );
}
