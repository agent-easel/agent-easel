import { useMemo } from "react";
import type { ScreenHeaderAction } from "app-platformchrome";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { Text, View } from "nitro-ui-renderer";
import { RunListCard } from "../components/RunRow.tsx";
import { RunListScreen } from "../components/RunListScreen.tsx";
import { groupInboxRuns } from "../runs/inbox-groups.ts";
import { startAvailableActions } from "../runs/start-availability.ts";
import { useRunRows } from "../runs/use-run-rows.ts";
import { Color, Spacing } from "../theme/tokens.ts";
import { useLastViewed } from "./use-last-viewed.ts";

export function InboxScreen({ actions }: { actions: ScreenHeaderAction[] }) {
  const { rows, error, now, fetchedAt, openRun, onAction, newRun, server } = useRunRows();
  const viewed = useLastViewed();
  const groups = useMemo(
    () => groupInboxRuns(rows, { now, lastViewedAt: (runId) => viewed.at.get(runId) }),
    [rows, viewed, fetchedAt],
  );
  return (
    <RunListScreen
      title="Inbox"
      actions={startAvailableActions(actions, !server.unreachable) as ScreenHeaderAction[]}
      error={error}
      onAction={onAction}
      newRun={newRun}
      server={server}
      gap={Spacing[5]}
    >
      <InboxGroup title="Needs you" runs={groups.needsYou} now={now} openRun={openRun} />
      <InboxGroup title="Working" runs={groups.working} now={now} openRun={openRun} />
      <InboxGroup title="New results" runs={groups.newResults} now={now} openRun={openRun} />
    </RunListScreen>
  );
}

function InboxGroup({
  title,
  runs,
  now,
  openRun,
}: {
  title: string;
  runs: readonly RunNavigationEntry[];
  now: string;
  openRun: (run: RunNavigationEntry) => void;
}) {
  if (runs.length === 0) return null;
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
      <Text fontSize={12} fontWeight="semibold" color={Color.subtleForeground}>
        {`${title.toUpperCase()} · ${String(runs.length)}`}
      </Text>
      <RunListCard runs={runs} now={now} openRun={openRun} />
    </View>
  );
}
