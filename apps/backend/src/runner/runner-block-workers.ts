import type { RunDefinitions, RunImage } from "@agent-easel/contracts";
import * as Effect from "effect/Effect";
import type { LaunchAttachment, LaunchPayload, LaunchReference, T3Threads } from "../t3/threads.ts";
import { isT3AuthorizationRequired, isT3Refusal, type T3Target } from "../t3/connection.ts";
import { attachmentSupport, type T3Support } from "../t3/contract.ts";
import { recoverOperation } from "./runner-effects.ts";
import { verifiedLaunchedThread } from "./launched-thread.ts";
import type { Delivery, RunStore } from "./run-store/run-store.ts";
import { intactPayload } from "../fingerprint.ts";
import { runTarget, type RunRow } from "./runner-types.ts";
import { unverified, verified } from "./runner-utils.ts";
import { launchStrategy, sameStrategy, WORKTREE_REJECTED } from "./run-workspace.ts";
import { now } from "../time.ts";
import { attachmentName, RUN_IMAGE_MISSING, type RunImages } from "../run-images.ts";
import {
  launchBody,
  workerTurn,
  type LaunchImage,
  type StoredLaunchPayload,
} from "./worker-payloads.ts";

const LAUNCH_REJECTED = {
  block: "T3 Code rejected the worker launch.",
  worktree: WORKTREE_REJECTED,
};
const IMAGE_MISSING = {
  block: RUN_IMAGE_MISSING,
  worktree: `The worker that creates the Run worktree could not launch: ${RUN_IMAGE_MISSING}.`,
};

const LAUNCH_RECOVERY =
  "Launch acknowledgement is uncertain. AgentEasel will search for the worker and will not launch another.";

/** Flow-input targets that launch with the accepted Start; a worktree Run starts only its creator. */
export function entryMessagesTooLong(
  definitions: RunDefinitions,
  images: readonly RunImage[],
  input: string,
) {
  const launched = images.map((image, index) => ({ ...image, ordinal: index + 1 }));
  const checked = new Set<string>();
  function tooLong(flow: RunDefinitions["flow"]): boolean {
    if (checked.has(flow.id)) return false;
    checked.add(flow.id);
    return flow.graph.flowInput.targetBlockIds.some((id) => {
      const block = flow.graph.blocks.find((entry) => entry.id === id);
      if (block?.kind === "subflow")
        return tooLong(definitions.subflows!.find((child) => child.id === block.flowId)!);
      const agent = blockAgent({ ...definitions, flow }, id);
      const body =
        agent && launchBody(agent.prompt, definitions.subflows?.length ? input : undefined);
      return !!body && workerTurn(body, "0".repeat(36), launched).length > 120000;
    });
  }
  return tooLong(definitions.flow);
}

function blockAgent(definitions: RunDefinitions, blockId: string) {
  const block = definitions.flow.graph.blocks.find((entry) => entry.id === blockId);
  return definitions.agents.find((entry) => block?.kind === "agent" && entry.id === block.agentId);
}

/** Pending launches are sent once. Reserved and uncertain ones are only searched. */
export function dispatchBlockLaunch(
  store: RunStore,
  t3: T3Threads,
  images: RunImages,
  runRow: RunRow,
  launch: Delivery,
  contextId: string,
  support: T3Support,
) {
  return Effect.gen(function* () {
    const checked = verifiedStoredLaunch(runRow, launch);
    if (!checked.ok) {
      yield* store.noteUnresolved(launch, checked.problem);
      return;
    }
    const context = { store, t3, images, runRow, launch, contextId, support };
    if (launch.state === "pending") {
      yield* sendPendingLaunch(context, checked.value);
      return;
    }
    yield* searchLaunchedWorker(context, checked.value);
  });
}

/** Uploads its images, reserves, then launches once; a lost reply leaves it uncertain. */
function sendPendingLaunch(context: LaunchContext, stored: StoredLaunchPayload) {
  const { store, t3, runRow, launch } = context;
  return Effect.gen(function* () {
    if (!runRow.gate_open) return;
    if (launch.recovery_not_before && launch.recovery_not_before > (yield* now)) return;
    const target = runTarget(runRow);
    const support = context.support.launch[runRow.workspace.mode];
    if (!support.supported) {
      yield* store.noteUnresolved(
        launch,
        support.explanation ??
          "T3 Code launch capabilities are unavailable. AgentEasel will retry this launch.",
      );
      return;
    }
    const { images: launchImages = [], ...payload } = stored;
    if (launchImages.length && (yield* store.launchTitleHeld(runRow.id, payload.title))) return;
    const attachments = yield* uploadLaunchImages(context, launchImages);
    if (!attachments) return;
    if (!(yield* store.reserveDelivery(runRow, launch, context.contextId, support.retryScope)))
      return;
    // Keep the stored ref/branch; the captured Flow owns whether T3 fetches origin.
    // Deriving that option here preserves pending launch records and their fingerprints.
    const workspace = runRow.definitions.flow.workspace;
    const workspaceStrategy =
      payload.workspaceStrategy.type === "worktree"
        ? {
            ...payload.workspaceStrategy,
            startFromOrigin: workspace.mode === "worktree" && workspace.base.kind === "default",
          }
        : payload.workspaceStrategy;
    const request = {
      ...payload,
      workspaceStrategy,
      ...(attachments.length ? { attachments } : {}),
    };
    yield* recoverOperation(
      Effect.gen(function* () {
        const reference = yield* Effect.tryPromise({
          try: () => t3.launchThread(target, request),
          catch: (error) => error,
        });
        yield* bindWorker(context, reference);
      }),
      (error) =>
        isT3Refusal(error)
          ? store.failLaunch(runRow, launch, LAUNCH_REJECTED)
          : isT3AuthorizationRequired(error)
            ? Effect.asVoid(store.deferUnauthorizedDelivery(launch))
            : store.noteLaunchUncertain(launch, LAUNCH_RECOVERY),
    );
  });
}

/** The stored launch still names the Run's environment, project, workspace, settings and turn. */
function verifiedStoredLaunch(run: RunRow, launch: Delivery) {
  if (!intactPayload(launch)) return unverified("Stored launch payload cannot be verified.");
  const payload = JSON.parse(launch.payload_json) as StoredLaunchPayload;
  const target = JSON.parse(launch.target_json) as T3Target;
  if (
    payload.clientRequestId !== launch.request_key ||
    target.environmentId !== run.environment_id ||
    target.projectId !== run.t3_project_id ||
    target.workspaceRoot !== run.workspace_root ||
    payload.environmentId !== run.environment_id ||
    payload.projectId !== run.t3_project_id ||
    !payload.workspaceStrategy ||
    !sameStrategy(payload.workspaceStrategy, launchStrategy(run.workspace, launch.block_id)) ||
    payload.interactionMode !== "default" ||
    !payload.title ||
    !payload.message ||
    !payload.modelSelection?.instanceId ||
    !payload.modelSelection.model
  )
    return unverified("Stored launch target cannot be verified.");
  return verified(payload);
}

/** A launch matches by its one execution. */
function searchLaunchedWorker(context: LaunchContext, payload: LaunchPayload) {
  const { store, t3, runRow, launch } = context;
  return Effect.gen(function* () {
    const current = yield* now;
    if (launch.recovery_not_before && launch.recovery_not_before > current) return;
    const miss = store.retryLaunchSearchLater(
      launch,
      LAUNCH_RECOVERY,
      current,
      retryNotBefore(current, launch.recovery_attempt + 1),
    );
    const bound = yield* store.boundWorkerThreads(runRow.environment_id);
    const launched = yield* verifiedLaunchedThread(t3, runRow, payload, bound);
    if (!launched) return yield* miss;
    yield* bindWorker(context, launched);
  });
}

function workerGroupName(number: number, title: string) {
  const prefix = `EASEL-${number}`;
  const label = title.replace(/\s+/gu, " ").trim();
  if (!label) return prefix;
  return `${prefix} · ${label}`
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
}

function bindWorker(context: LaunchContext, reference: LaunchReference) {
  const { store, t3, runRow, launch, support } = context;
  return Effect.gen(function* () {
    const title = yield* store.bindLaunchedWorker(runRow, launch, reference);
    if (title === undefined || !support.threadGroups) return;
    // Sidebar organization must never hold dispatch or affect launch recovery.
    void Promise.resolve()
      .then(() =>
        t3.setGroup(runTarget(runRow), reference.threadId, {
          id: runRow.id,
          name: workerGroupName(runRow.number, title),
        }),
      )
      .catch(() => undefined);
  });
}

/** One retry delay schedule for launch searches and image uploads: 1 s doubling to 60 s. */
function retryNotBefore(current: string, attempt: number) {
  const delay = Math.min(60_000, 1000 * 2 ** Math.min(attempt - 1, 16));
  return new Date(Date.parse(current) + delay).toISOString();
}

type LaunchContext = {
  store: RunStore;
  t3: T3Threads;
  images: RunImages;
  runRow: RunRow;
  launch: Delivery;
  contextId: string;
  /** The drive pass's support answers. */
  support: T3Support;
};

/**
 * Uploads the launch's Run images to T3 before reservation, anew for every dispatch: T3 ids are
 * never saved. Undefined leaves the launch pending (retried with backoff) or cancels it when
 * Factory no longer holds the bytes.
 */
function uploadLaunchImages(context: LaunchContext, launchImages: readonly LaunchImage[]) {
  return Effect.gen(function* () {
    if (!launchImages.length) return [];
    const { store, t3, images, runRow, launch } = context;
    const target = runTarget(runRow);
    const support = attachmentSupport(context.support, launchImages.length);
    if (!support.supported) {
      yield* store.noteUnresolved(
        launch,
        `T3 Code no longer accepts image attachments. AgentEasel will retry this launch. ${support.explanation}`,
      );
      return undefined;
    }
    const attachments: LaunchAttachment[] = [];
    for (const image of launchImages) {
      const stored = yield* images.storedBytes(image.sha256).pipe(Effect.result);
      if (stored._tag === "Failure")
        return yield* noteUploadFailure(context, "AgentEasel could not read the image.");
      const bytes = stored.success;
      if (bytes.kind === "missing") {
        yield* store.failLaunch(runRow, launch, IMAGE_MISSING);
        return undefined;
      }
      const upload = {
        name: attachmentName(image.ordinal, image.name),
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
      };
      const uploaded = yield* Effect.tryPromise({
        try: () => t3.uploadAttachment(target, upload, bytes.data),
        catch: (error) => error,
      }).pipe(Effect.result);
      if (uploaded._tag === "Failure")
        return yield* noteUploadFailure(context, uploadFailureReason(uploaded.failure));
      attachments.push({ type: "image", id: uploaded.success, ...upload });
    }
    return attachments;
  });
}

const uploadFailureReason = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "T3 Code did not accept the upload.";

/** The launch stays pending: nothing was launched, so this is neither a Block error nor a Problem. */
function noteUploadFailure(context: LaunchContext, reason: string) {
  const { store, launch } = context;
  return Effect.gen(function* () {
    const current = yield* now;
    const notBefore = retryNotBefore(current, launch.recovery_attempt + 1);
    yield* store.retryImageUploadLater(
      launch,
      `Image upload to T3 Code failed: ${reason}`,
      current,
      notBefore,
    );
    return undefined;
  });
}
