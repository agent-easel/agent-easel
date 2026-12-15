import { useEffect, useSyncExternalStore } from "react";
import type { LastViewedSnapshot } from "./last-viewed.ts";
import { lastViewed } from "./native-last-viewed.ts";

const subscribe = (listener: () => void) => lastViewed.subscribe(listener);
const snapshot = () => lastViewed.view;

export function useLastViewed(): LastViewedSnapshot {
  const viewed = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    void lastViewed.sync();
  }, []);
  return viewed;
}
