import { useEffect } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { desktopBridge } from "./desktop-bridge.ts";
import { runListView } from "./run-list-view.ts";
import { useDefinitionLink } from "./use-definition-link.ts";
import type { SubflowInvocationPath } from "@agent-easel/contracts";

/**
 * Applies notification and Dock click routes from the desktop shell. Mounted in the app shell, so
 * a route chosen at launch waits behind the connection gate. Routes use ordinary navigation:
 * closing Settings or Studio still asks about unsaved edits, and leaving the New Run view keeps
 * its draft. A route never performs a Run action.
 */
export function useDesktopRoutes() {
  const navigate = useNavigate();
  const router = useRouter();
  const { open, warning, dismiss } = useDefinitionLink();
  useEffect(() => {
    const desktop = desktopBridge();
    if (!desktop) return;
    return desktop.onRoute((route) => {
      if (route.kind === "link") {
        open(route.url);
        return;
      }
      if (route.kind === "needs-you") {
        runListView.showNeedsYou();
        // The Run list shows behind no Settings or Studio.
        void navigate({ to: router.state.location.pathname, search: {}, resetScroll: false });
        return;
      }
      const routedActivation = (router.latestLocation.state.routedActivation ?? 0) + 1;
      void navigate({
        to: "/runs/$runId",
        params: { runId: route.runId },
        search: {},
        state: {
          routedActivation,
          routedBlock: route.blockId,
          ...(route.attentionId && { routedAttentionId: route.attentionId }),
          ...(route.revealOverview && { routedOverview: true }),
        },
      });
    });
  }, [navigate, router, open]);
  return { warning, dismiss };
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** A desktop route's Block to select in the Run it opened; null opens the Run overview. */
    routedBlock?: string | null;
    routedActivation?: number;
    routedAttentionId?: string;
    routedOverview?: true;
    routedInvocation?: SubflowInvocationPath | undefined;
  }
}
