import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "@tanstack/react-router";
import { parseDefinitionLink } from "@agent-easel/contracts";
import { api } from "./api.ts";
import { useServerId } from "./client-scope.ts";
import { useTransport, OfflineError } from "./transport.ts";
import { studioMask, type StudioSelection } from "./settings-navigation.ts";
import type { LinkWarningState } from "./components/link-warning.tsx";

let requested: { url: string; from: string } | null = null;
let blockFocusRequest = 0;
const listeners = new Set<() => void>();
const requests = {
  focusRequest: () => ++blockFocusRequest,
  get: () => requested,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  open(url: string, from: string) {
    requested = { url, from };
    for (const listener of listeners) listener();
  },
  clear() {
    requested = null;
    for (const listener of listeners) listener();
  },
};

export function useDefinitionLink() {
  const router = useRouter();
  const serverId = useServerId();
  const connection = useTransport();
  const pending = useSyncExternalStore(requests.subscribe, requests.get, requests.get);
  const [warning, setWarning] = useState<LinkWarningState | null>(null);
  const open = useCallback(
    (url: string) => requests.open(url, router.state.location.href),
    [router],
  );
  const dismiss = useCallback(() => setWarning(null), []);
  useEffect(
    () =>
      router.subscribe("onResolved", ({ pathChanged, hrefChanged, toLocation }) => {
        if (pathChanged || hrefChanged) {
          if (requests.get()?.from === toLocation.href) return;
          requests.clear();
          setWarning(null);
        }
      }),
    [router],
  );
  useEffect(() => {
    if (!pending) return;
    let active = true;
    const current = () => active && requests.get() === pending;
    const fail = (target: string, reason: string, retry = false) => {
      if (!current()) return;
      setWarning({ target, reason });
      if (!retry) requests.clear();
    };
    const target = parseDefinitionLink(pending.url);
    if (!target) {
      fail("the link target", "The link is malformed or uses an unsupported target.");
      return;
    }
    const label = `${target.kind === "agent" ? "Agent" : target.kind === "run" ? "Run" : "Flow"} ${target.id}`;
    if (serverId !== target.serverId) {
      fail(label, "The link belongs to a different server. The selected server hasn't changed.");
      return;
    }
    if (connection.kind !== "online") {
      fail(label, "Waiting for the selected server to reconnect.", true);
      return;
    }
    if (target.kind === "run") {
      void api.getRun(target.id).then(
        (run) => {
          if (!current()) return;
          if (run.id !== target.id || run.task.projectId !== target.projectId) {
            fail(label, "The link's identity or owning Project doesn't match the saved Run.");
            return;
          }
          requests.clear();
          setWarning(null);
          void router.navigate({
            to: "/runs/$runId",
            params: { runId: run.id },
            search: {},
            state: {
              routedActivation: (router.latestLocation.state.routedActivation ?? 0) + 1,
              routedBlock: null,
              routedOverview: true,
            },
          });
        },
        (cause: unknown) => {
          fail(
            label,
            cause instanceof OfflineError
              ? "Waiting for the selected server to reconnect."
              : "The Run is missing or can't be read with this connection.",
            cause instanceof OfflineError,
          );
        },
      );
      return () => {
        active = false;
      };
    }
    const read = target.kind === "agent" ? api.getAgent(target.id) : api.getFlow(target.id);
    void read.then(
      (definition) => {
        if (!current()) return;
        if (definition.id !== target.id || definition.projectId !== target.projectId) {
          fail(label, "The link's identity or owning Project doesn't match the saved definition.");
          return;
        }
        const selection: StudioSelection =
          target.kind === "agent"
            ? { tab: "agents", agentId: definition.id }
            : {
                tab: "flows",
                flowId: definition.id,
                ...(target.kind === "flow-block" && {
                  blockFocus: {
                    blockId: target.blockId,
                    blockName: target.blockName,
                    blockFlowId: target.blockFlowId,
                    revision: definition.revision,
                    placementPath: target.placementPath,
                    request: requests.focusRequest(),
                  },
                }),
              };
        requests.clear();
        setWarning(null);
        void router.navigate({
          to: router.state.location.pathname,
          search: { studio: selection },
          mask: studioMask(selection),
          resetScroll: false,
        });
      },
      (cause: unknown) => {
        fail(
          label,
          cause instanceof OfflineError
            ? "Waiting for the selected server to reconnect."
            : "The definition is missing or can't be read with this connection.",
          cause instanceof OfflineError,
        );
      },
    );
    return () => {
      active = false;
    };
  }, [pending, serverId, connection.kind, router]);
  return { open, warning, dismiss };
}
