import { assert } from "@effect/vitest";
import type { T3Threads, ThreadGroup } from "../../src/t3/threads.ts";
import type { TestContext } from "@effect/vitest";
import { authorizedLiveOAuth } from "./boundaries-setup.ts";
import type { ControlledT3Threads } from "./controlled-t3-threads.ts";
import { refuseGroupWritesAfterDispatch } from "./scenarios.ts";

/** T3's settled answer for the waited run; `resultRun` is whatever run T3 answered from. */
export const settledWait = {
  threadId: "worker",
  runId: "latest-run",
  status: "completed",
  timedOut: false,
  resultRun: { runId: "latest-run", status: "completed" },
};

/** The live HTTP adapter against a T3 server answering `t3_thread_wait` with `wait`. */
export async function threadWire(c: TestContext, options: { wait: Record<string, unknown> }) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const fixture = await authorizedLiveOAuth(c, {
    wait: (args) => {
      calls.push({ name: "wait", args });
      return options.wait;
    },
  });
  return { ...fixture, calls };
}

export async function expiredRenameSession(c: TestContext, threads: T3Threads) {
  const wire = await authorizedLiveOAuth(c);
  const { authorizationIdentity } = await wire.live.contract.inspect({ endpoint: wire.endpoint });
  assert(authorizationIdentity);
  wire.external.dropSessions(true);
  const original = threads.renameThread;
  threads.renameThread = (target, request) =>
    wire.threads.renameThread(
      { ...target, endpoint: wire.endpoint, authorizationIdentity },
      request,
    );
  return {
    executed: () =>
      wire.external.sessionRequests.filter((request) => request.tool === "t3_thread_update"),
    restore: () => {
      threads.renameThread = original;
    },
  };
}

async function groupWritesRefusedAfterExpiry(
  c: TestContext,
  threads: ControlledT3Threads,
  expired: "session" | "grant",
  refused: (threadId: string) => boolean,
) {
  const answered: string[] = [];
  const wire = await authorizedLiveOAuth(
    c,
    {
      group: ({ threadId, group }) => {
        const id = String(threadId);
        if (refused(id)) {
          answered.push(id);
          return { content: [], isError: true };
        }
        threads.groups.set(id, group as ThreadGroup);
        return { content: [], structuredContent: { sequence: 1 } };
      },
    },
    { open: { connectionRetryMs: 60_000 } },
  );
  const { authorizationIdentity } = await wire.live.contract.inspect({ endpoint: wire.endpoint });
  assert(authorizationIdentity);
  const refusals: string[] = [];
  threads.setGroup = async (target, threadId, group) => {
    const live = { ...target, endpoint: wire.endpoint, authorizationIdentity };
    if (!refused(threadId)) return wire.threads.setGroup(live, threadId, group);
    if (expired === "session") wire.external.dropSessions();
    else wire.external.expireAccess();
    const before = answered.length;
    let turnedAway = false;
    const refuseDispatch = async () => {
      turnedAway = true;
      await target.refuseDispatch();
    };
    try {
      await wire.threads.setGroup({ ...live, refuseDispatch }, threadId, group);
    } finally {
      if (turnedAway && answered.slice(before).includes(threadId)) refusals.push(threadId);
    }
  };
  return refusals;
}

type GroupRefusal = (
  c: TestContext,
  threads: ControlledT3Threads,
  refused: (threadId: string) => boolean,
) => Promise<string[]>;

export const groupAssignmentRefusals: readonly { readonly how: string; refuse: GroupRefusal }[] = [
  {
    how: "outright",
    refuse: async (_c, threads, refused) => refuseGroupWritesAfterDispatch(threads, refused),
  },
  {
    how: "after its MCP session expired",
    refuse: (c, threads, refused) => groupWritesRefusedAfterExpiry(c, threads, "session", refused),
  },
  {
    how: "after its access grant expired",
    refuse: (c, threads, refused) => groupWritesRefusedAfterExpiry(c, threads, "grant", refused),
  },
];
