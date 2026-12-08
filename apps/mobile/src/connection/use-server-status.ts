import { useCallback } from "react";
import { refreshEverything } from "./retry-server.ts";
import { useUnreachable } from "./use-unreachable.ts";

export function useServerStatus(alsoRefresh?: () => Promise<unknown>) {
  const unreachable = useUnreachable();
  const retry = useCallback(() => {
    void refreshEverything(...(alsoRefresh ? [alsoRefresh()] : []));
  }, [alsoRefresh]);
  return { unreachable, retry };
}
