import * as Effect from "effect/Effect";
import {
  serverUpdateOperations,
  type Result,
  type ServerUpdate,
  type ServerUpdateAction,
  type UpdateChannel,
} from "@agent-easel/contracts";
import { resultResponse, standardBody } from "./http-support.ts";
import type { RouteEntries } from "./route-table.ts";
import type { AgentEasel } from "./open-factory.ts";
import { failure } from "./result.ts";

/** The desktop installation's updater; source runs have none and report updates as unsupported. */
export interface ApplicationUpdates {
  status(): Omit<ServerUpdate, "application" | "openRunCount">;
  run(action: ServerUpdateAction): Promise<Result<null>>;
  setChannel(channel: UpdateChannel): Promise<Result<null>>;
}

const actionTimeoutMs = 30_000;

const refusedOnSource = () =>
  Promise.resolve(failure("conflict", "This server cannot be updated remotely."));

const sourceUpdates: ApplicationUpdates = {
  status: () => ({
    channel: null,
    update: {
      state: "unsupported",
      version: null,
      progress: null,
      downloadedBytes: null,
      totalBytes: null,
      releaseNotes: null,
      checkedAt: null,
      message: "This server runs from a source checkout. Update it on its host.",
    },
  }),
  run: refusedOnSource,
  setChannel: refusedOnSource,
};

function requestedChannel(input: unknown): UpdateChannel | undefined {
  const channel =
    typeof input === "object" && input !== null && "channel" in input ? input.channel : undefined;
  return channel === "stable" || channel === "beta" ? channel : undefined;
}

/**
 * Approved clients and the host panel read and operate the server's updater. Installing
 * restarts the server without Stopping Runs; the requesting client confirms first.
 */
export function serverUpdateRoutes(
  factory: AgentEasel,
  application: string,
  updates: ApplicationUpdates = sourceUpdates,
): RouteEntries<typeof serverUpdateOperations> {
  const read = async (): Promise<Result<ServerUpdate>> => {
    const lifecycle = await factory.getHostLifecycle();
    if (!lifecycle.ok) return lifecycle;
    return {
      ok: true,
      value: { application, ...updates.status(), openRunCount: lifecycle.value.openRunCount },
    };
  };
  // A feed check waits on the network; the request returns and the check continues there.
  const bounded = (work: Promise<Result<null>>) =>
    Promise.race([
      work,
      new Promise<Result<null>>((resolve) =>
        setTimeout(
          () => resolve(failure("internal", "The server is still working on the update request.")),
          actionTimeoutMs,
        ).unref(),
      ),
    ]);
  const operate = (work: () => Promise<Result<null>>) =>
    Effect.map(
      Effect.promise(async () => {
        const result = await bounded(work());
        return result.ok ? read() : result;
      }),
      (result) => resultResponse(result),
    );
  const action = (name: ServerUpdateAction) => ({
    handle: () => operate(() => updates.run(name)),
  });
  return {
    getServerUpdate: {
      handle: () => Effect.map(Effect.promise(read), (result) => resultResponse(result)),
    },
    checkServerUpdate: action("check"),
    downloadServerUpdate: action("download"),
    installServerUpdate: action("install"),
    setServerUpdateChannel: {
      body: standardBody,
      handle: ({ input }) => {
        const channel = requestedChannel(input);
        return channel
          ? operate(() => updates.setChannel(channel))
          : Effect.succeed(
              resultResponse(failure("validation", "Choose the stable or beta channel.")),
            );
      },
    },
  };
}
