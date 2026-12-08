import { useCallback } from "react";
import { useServerStatus } from "../connection/use-server-status.ts";
import { refreshRunDetail } from "./native-run-detail.ts";

export function useRunServerStatus(runId: string) {
  const refreshThis = useCallback(() => refreshRunDetail(runId), [runId]);
  return useServerStatus(refreshThis);
}
