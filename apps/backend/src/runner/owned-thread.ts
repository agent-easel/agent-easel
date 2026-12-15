import * as Effect from "effect/Effect";
import type { T3Threads } from "../t3/threads.ts";
import type { T3ContractSnapshot } from "../t3/contract.ts";
import {
  isT3AuthorizationRequired,
  sameT3Environment,
  type T3EnvironmentTarget,
} from "../t3/connection.ts";
import { recoverOperation } from "./runner-effects.ts";

/** One request for a thread: `claim` records it in the Run store and answers false when it was
 * already recorded. */
type OwnedThreadRequest = {
  readonly threadId: string;
  readonly claim: Effect.Effect<boolean, unknown>;
  readonly release: Effect.Effect<unknown, unknown>;
};

export function openOwnedThreads(t3: T3Threads) {
  /** Undefined unless the snapshot is the owner's and supports the request; otherwise a sender
   * that answers whether T3 accepted the request. */
  function requester<R extends OwnedThreadRequest>(
    target: T3EnvironmentTarget,
    snapshot: T3ContractSnapshot,
    supported: boolean,
    send: (request: R) => Promise<void>,
  ) {
    if (!sameT3Environment(snapshot.environment, target) || !supported) return undefined;
    return (request: R) =>
      Effect.gen(function* () {
        if (!(yield* request.claim)) return false;
        return yield* recoverOperation(
          Effect.as(Effect.tryPromise({ try: () => send(request), catch: (error) => error }), true),
          (error) =>
            isT3AuthorizationRequired(error)
              ? Effect.as(request.release, false)
              : Effect.succeed(false),
        );
      });
  }

  /** Native settlement of finished threads. */
  const settler = (target: T3EnvironmentTarget, snapshot: T3ContractSnapshot) =>
    requester<OwnedThreadRequest>(
      target,
      snapshot,
      snapshot.support.settle.supported,
      ({ threadId }) => t3.settleThread(target, { threadId }),
    );

  /** A keyed Stop of threads that may still run, including their delegated work. */
  const stopper = (target: T3EnvironmentTarget, snapshot: T3ContractSnapshot) =>
    requester<OwnedThreadRequest & { readonly clientRequestId: string }>(
      target,
      snapshot,
      snapshot.support.stop.supported,
      ({ threadId, clientRequestId }) => t3.stopThread(target, { threadId, clientRequestId }),
    );

  return { settler, stopper };
}

export type OwnedThreads = ReturnType<typeof openOwnedThreads>;
