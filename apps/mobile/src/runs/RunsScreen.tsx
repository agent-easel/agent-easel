import type { ScreenHeaderAction } from "app-platformchrome";
import { RunListCard } from "../components/RunRow.tsx";
import { RunListScreen } from "../components/RunListScreen.tsx";
import { useRunRows } from "./use-run-rows.ts";

export function RunsScreen({ actions }: { actions: ScreenHeaderAction[] }) {
  const { rows, error, now, openRun, onAction, newRun } = useRunRows();
  return (
    <RunListScreen title="Runs" actions={actions} error={error} onAction={onAction} newRun={newRun}>
      {rows.map((run) => (
        <RunListCard key={run.id} runs={[run]} now={now} openRun={openRun} />
      ))}
    </RunListScreen>
  );
}
