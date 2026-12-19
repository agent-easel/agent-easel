import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import type { ScheduledWait } from "./run-store/run-store.ts";

type TimerEntry = {
  fiber: Fiber.Fiber<unknown, unknown> | undefined;
  done: boolean;
  cancelled: boolean;
};

/**
 * One wake-up per pending Wait arrival on the Runner's clock. The deadline is durable in the Run
 * store; a wake-up only asks the Runner to drive the Run, whose dispatch pass forwards every due
 * arrival through the store's guarded transition. A lost or extra wake-up therefore changes
 * nothing: restart schedules the pending arrivals again and the reconcile sweep catches overdue
 * ones. The Runner keeps a second set, on the same terms, for Run title generation deadlines.
 */
export function makeWaitTimers(
  scope: Scope.Scope,
  wake: (runId: string) => Effect.Effect<void, unknown>,
) {
  const timers = new Map<string, TimerEntry>();
  let closed = false;

  const deleteEntry = (id: string, entry: TimerEntry) => {
    if (timers.get(id) === entry) timers.delete(id);
  };

  /** Wakes the arrival's Run at its deadline, at once when it already passed; an arrival already
   * scheduled keeps its wake-up. */
  const schedule = (wait: ScheduledWait) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        if (closed || timers.has(wait.id)) return Effect.void;
        const entry: TimerEntry = { fiber: undefined, done: false, cancelled: false };
        timers.set(wait.id, entry);

        const releaseEntry = () => {
          entry.cancelled = true;
          deleteEntry(wait.id, entry);
        };

        return Effect.gen(function* () {
          const now = yield* restore(Clock.currentTimeMillis);
          if (closed || entry.cancelled) {
            deleteEntry(wait.id, entry);
            return;
          }
          const delay = Math.max(0, Date.parse(wait.deadlineAt) - now);
          const fiber = yield* Effect.forkIn(
            Effect.interruptible(
              Effect.sleep(delay).pipe(
                Effect.andThen(
                  Effect.suspend(() => {
                    entry.done = true;
                    deleteEntry(wait.id, entry);
                    return closed || entry.cancelled ? Effect.void : wake(wait.runId);
                  }),
                ),
              ),
            ),
            scope,
          );
          if (closed || entry.cancelled) {
            deleteEntry(wait.id, entry);
            yield* Fiber.interrupt(fiber);
            return;
          }
          if (entry.done) return;
          entry.fiber = fiber;
        }).pipe(Effect.onError(() => Effect.sync(releaseEntry)));
      }),
    );

  /** Disables the wake-up of an arrival forwarded before its deadline. */
  const cancel = (arrivalId: string) =>
    Effect.gen(function* () {
      const entry = timers.get(arrivalId);
      if (!entry) return;
      entry.cancelled = true;
      timers.delete(arrivalId);
      if (entry.fiber) {
        yield* Fiber.interrupt(entry.fiber);
      }
    });

  /** Stops every pending wake-up; the deadlines stay in the Run store for the next owner. */
  const close = () =>
    Effect.gen(function* () {
      closed = true;
      const entries = [...timers.values()];
      timers.clear();
      const fibers: Array<Fiber.Fiber<unknown, unknown>> = [];
      for (const entry of entries) {
        entry.cancelled = true;
        if (entry.fiber) {
          fibers.push(entry.fiber);
        }
      }
      yield* Fiber.interruptAll(fibers);
    });

  return { schedule, cancel, close };
}
