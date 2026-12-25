import type { ScreenHeaderAction } from "app-platformchrome";
import { RunListCard } from "../components/RunRow.tsx";
import { RunListScreen } from "../components/RunListScreen.tsx";
import { useRunRows } from "./use-run-rows.ts";

export function RunsScreen({ actions }: { actions: ScreenHeaderAction[] }) {
  const { rows, error, now, openRun, onAction, newRun, server } = useRunRows();
  return (
    <RunListScreen
      title="Runs"
      actions={actions}
      error={error}
      onAction={onAction}
      newRun={newRun}
      server={server}
      empty={rows.length === 0 ? "No Runs yet" : null}
      total={rows.length}
    >
      {(mounted) =>
        rows
          .slice(0, mounted)
          .map((run) => <RunListCard key={run.id} runs={[run]} now={now} openRun={openRun} />)
      }
    </RunListScreen>
  );
}
