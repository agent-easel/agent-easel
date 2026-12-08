import { useCallback } from "react";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { useNavigation } from "nitro-ui-navigation";
import type { ServerStatus } from "../components/RunListScreen.tsx";
import type { RunStack } from "../screens/run-routes.ts";
import type { RunNavigationSnapshot } from "./run-navigation.ts";
import { useServerStatus } from "../connection/use-server-status.ts";
import { useRuns } from "./use-runs.ts";

export function useRunRows(): RunNavigationSnapshot & {
  readonly now: string;
  readonly openRun: (run: RunNavigationEntry) => void;
  readonly onAction: (id: string) => void;
  readonly newRun: () => void;
  readonly goBack: () => void;
  readonly server: ServerStatus;
} {
  const navigation = useNavigation<RunStack>();
  const { rows, error, fetchedAt, refreshing } = useRuns();
  const openRun = useCallback(
    (run: RunNavigationEntry) => navigation.navigate("RunDetail", { runId: run.id }),
    [navigation],
  );
  const { unreachable, retry } = useServerStatus();
  const newRun = useCallback(() => {
    if (!unreachable) navigation.navigate("NewRun", undefined);
  }, [navigation, unreachable]);
  const onAction = useCallback(
    (id: string) => {
      if (id === "search") navigation.navigate("RunSearch");
      if (id === "settings") navigation.navigate("Connection");
      if (id === "new-run") newRun();
    },
    [navigation, newRun],
  );
  const goBack = useCallback(() => navigation.goBack(), [navigation]);
  return {
    rows,
    error,
    fetchedAt,
    refreshing,
    now: fetchedAt ?? new Date().toISOString(),
    openRun,
    onAction,
    newRun,
    goBack,
    server: { unreachable, fetchedAt, retry },
  };
}
