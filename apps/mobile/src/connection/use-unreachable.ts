import { useSyncExternalStore } from "react";
import { serverReachability } from "../access/native-offline.ts";

const unreachable = () => serverReachability.state === "unreachable";

export function useUnreachable(): boolean {
  return useSyncExternalStore(serverReachability.subscribe, unreachable);
}
