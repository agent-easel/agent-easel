import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useNavigation } from "nitro-ui-navigation";
import {
  refreshRunNavigation,
  runNavigationSnapshot,
  subscribeRunNavigation,
  type RunNavigationSnapshot,
} from "./run-navigation.ts";
import { RUN_REFRESH_MS } from "./refresh.ts";

export function useRuns(): RunNavigationSnapshot {
  const navigation = useNavigation();
  const subscribe = useCallback((listener: () => void) => subscribeRunNavigation(listener), []);
  const snapshot = useSyncExternalStore(subscribe, runNavigationSnapshot);
  useEffect(() => {
    const refresh = () => void refreshRunNavigation();
    refresh();
    const timer = setInterval(refresh, RUN_REFRESH_MS);
    const unsubscribe = navigation.addListener("focus", refresh);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [navigation]);
  return snapshot;
}
