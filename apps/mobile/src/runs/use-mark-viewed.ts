import { useEffect } from "react";
import { lastViewed } from "../inbox/native-last-viewed.ts";

export function useMarkRunViewed(runId: string) {
  useEffect(() => {
    if (runId) void lastViewed.mark(runId);
  }, [runId]);
}
