import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useNavigation } from "nitro-ui-navigation";
import type { RunDetailSnapshot } from "./run-detail.ts";
import {
  closeRunDetailScope,
  openRunDetailScope,
  pollRunDetail,
  refreshRunDetail,
  runDetailSnapshot,
  subscribeRunDetail,
} from "./native-run-detail.ts";
import { RUN_REFRESH_MS } from "./refresh.ts";

export function useRunDetail(runId: string, scope: readonly string[] = []): RunDetailSnapshot {
  const navigation = useNavigation();
  const key = scope.length === 0 ? "root" : scope.join("/");
  const requested = useRef(scope);
  requested.current = scope;
  const subscribe = useCallback(
    (listener: () => void) => subscribeRunDetail(runId, listener),
    [runId],
  );
  const snapshot = useCallback(() => runDetailSnapshot(runId), [runId]);
  const viewed = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    const open = () => openRunDetailScope(runId, key, requested.current);
    open();
    const timer = setInterval(() => void pollRunDetail(runId), RUN_REFRESH_MS);
    const unsubscribe = navigation.addListener("focus", () => void refreshRunDetail(runId));
    return () => {
      clearInterval(timer);
      unsubscribe();
      closeRunDetailScope(runId, key);
    };
  }, [key, navigation, runId]);
  return viewed;
}
