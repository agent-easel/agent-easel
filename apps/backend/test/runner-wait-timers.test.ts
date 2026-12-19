import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { makeWaitTimers } from "../src/runner/runner-wait-timers.ts";

const wrapClock = (
  base: Clock.Clock,
  overrides: {
    readonly currentTimeMillis?: Effect.Effect<number>;
    readonly sleep?: (duration: Duration.Duration) => Effect.Effect<void>;
  },
): Clock.Clock => ({
  currentTimeMillis: overrides.currentTimeMillis ?? base.currentTimeMillis,
  currentTimeMillisUnsafe: () => base.currentTimeMillisUnsafe(),
  currentTimeNanos: base.currentTimeNanos,
  currentTimeNanosUnsafe: () => base.currentTimeNanosUnsafe(),
  monotonicTimeNanos: base.monotonicTimeNanos,
  monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
  sleep: overrides.sleep ?? ((duration) => base.sleep(duration)),
});

const eagerScheduler: Scheduler.Scheduler = {
  executionMode: "sync",
  shouldYield: () => false,
  makeDispatcher: () => ({
    scheduleTask: (task) => {
      task();
    },
    flush: () => {},
  }),
};

const makePausedClock = (baseClock: Clock.Clock) =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const clock = wrapClock(baseClock, {
      currentTimeMillis: Effect.gen(function* () {
        yield* Deferred.succeed(entered, undefined);
        yield* Deferred.await(release);
        return yield* baseClock.currentTimeMillis;
      }),
    });
    return { clock, entered, release };
  });

const makeImmediateZeroSleepClock = (baseClock: Clock.Clock) =>
  wrapClock(baseClock, {
    sleep: (duration) =>
      Duration.toMillis(duration) <= 0 ? Effect.void : baseClock.sleep(duration),
  });

const makeWakeRecorder = () =>
  Effect.gen(function* () {
    const wakes: Array<string> = [];
    const firstWake = yield* Deferred.make<void>();
    const wake = (runId: string) =>
      Effect.gen(function* () {
        wakes.push(runId);
        yield* Deferred.succeed(firstWake, undefined);
      });
    return { wakes, firstWake, wake };
  });

const makePostClockGapHarness = (
  baseClock: Clock.Clock,
  baseScheduler: Scheduler.Scheduler,
  yieldAfterOps: number,
) =>
  Effect.gen(function* () {
    let opsAfterClock = 0;
    let clockReturned = false;
    let armed = true;
    const gapReached = yield* Deferred.make<void>();
    const releaseGap = yield* Deferred.make<void>();
    const clock = wrapClock(baseClock, {
      currentTimeMillis: Effect.gen(function* () {
        const value = yield* baseClock.currentTimeMillis;
        clockReturned = true;
        return value;
      }),
    });
    const scheduler: Scheduler.Scheduler = {
      executionMode: baseScheduler.executionMode,
      shouldYield: (fiber) => {
        if (clockReturned && armed) {
          opsAfterClock += 1;
          if (opsAfterClock >= yieldAfterOps) return true;
        }
        return baseScheduler.shouldYield(fiber);
      },
      makeDispatcher: () => {
        const dispatcher = baseScheduler.makeDispatcher();
        return {
          scheduleTask: (task, priority) => {
            if (opsAfterClock >= yieldAfterOps && armed) {
              armed = false;
              void Effect.runPromise(Deferred.succeed(gapReached, undefined));
              void Effect.runPromise(
                Deferred.await(releaseGap).pipe(
                  Effect.andThen(
                    Effect.sync(() => {
                      dispatcher.scheduleTask(task, priority);
                    }),
                  ),
                ),
              );
              return;
            }
            dispatcher.scheduleTask(task, priority);
          },
          flush: () => dispatcher.flush(),
        };
      },
    };
    return { clock, scheduler, gapReached, releaseGap };
  });

it.effect("concurrent schedule calls for the same wait id fork at most one wake-up fiber", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // Arrange
      const scope = yield* Scope.Scope;
      const recorder = yield* makeWakeRecorder();
      const timers = makeWaitTimers(scope, recorder.wake);
      const baseClock = yield* Clock.Clock;
      const now = yield* baseClock.currentTimeMillis;
      const wait = {
        id: "wait-1",
        runId: "run-1",
        deadlineAt: new Date(now + 1_000).toISOString(),
      };
      const paused = yield* makePausedClock(baseClock);

      // Act
      const first = yield* Effect.forkChild(
        timers.schedule(wait).pipe(Effect.provideService(Clock.Clock, paused.clock)),
      );
      yield* Deferred.await(paused.entered);
      yield* timers.schedule(wait);
      yield* Deferred.succeed(paused.release, undefined);
      yield* Fiber.join(first);
      yield* TestClock.adjust(1_000);

      // Assert
      expect(recorder.wakes).toStrictEqual(["run-1"]);
    }),
  ),
);

it.effect("schedule racing close never leaves a running timer fiber after close", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // Arrange
      const scope = yield* Scope.Scope;
      const recorder = yield* makeWakeRecorder();
      const timers = makeWaitTimers(scope, recorder.wake);
      const baseClock = yield* Clock.Clock;
      const now = yield* baseClock.currentTimeMillis;
      const wait = {
        id: "wait-1",
        runId: "run-1",
        deadlineAt: new Date(now + 1_000).toISOString(),
      };
      const paused = yield* makePausedClock(baseClock);

      // Act
      const scheduling = yield* Effect.forkChild(
        timers.schedule(wait).pipe(Effect.provideService(Clock.Clock, paused.clock)),
      );
      yield* Deferred.await(paused.entered);
      yield* timers.close();
      yield* Deferred.succeed(paused.release, undefined);
      yield* Fiber.join(scheduling);
      yield* TestClock.adjust(1_000);

      // Assert
      expect(recorder.wakes).toStrictEqual([]);
    }),
  ),
);

it.effect("close racing between forkIn and fiber registration interrupts the forked fiber", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // Arrange
      const scope = yield* Scope.Scope;
      const recorder = yield* makeWakeRecorder();
      const timers = makeWaitTimers(scope, recorder.wake);
      const baseClock = yield* Clock.Clock;
      const now = yield* baseClock.currentTimeMillis;
      const wait = {
        id: "wait-1",
        runId: "run-1",
        deadlineAt: new Date(now + 1_000).toISOString(),
      };
      const closeOnSleepClock = wrapClock(baseClock, {
        sleep: (duration) => timers.close().pipe(Effect.andThen(baseClock.sleep(duration))),
      });

      // Act
      yield* timers
        .schedule(wait)
        .pipe(
          Effect.provideService(Clock.Clock, closeOnSleepClock),
          Effect.provideService(Scheduler.Scheduler, eagerScheduler),
        );
      yield* TestClock.adjust(1_000);

      // Assert
      expect(recorder.wakes).toStrictEqual([]);
    }),
  ),
);

it.effect(
  "zero-delay wait does not leave a stale completed fiber in the map blocking future schedule calls",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const scope = yield* Scope.Scope;
        const recorder = yield* makeWakeRecorder();
        const timers = makeWaitTimers(scope, recorder.wake);
        const baseClock = yield* Clock.Clock;
        const immediateZeroSleepClock = makeImmediateZeroSleepClock(baseClock);
        const now = yield* baseClock.currentTimeMillis;

        // Act
        yield* timers
          .schedule({
            id: "wait-zero",
            runId: "run-1",
            deadlineAt: new Date(now).toISOString(),
          })
          .pipe(
            Effect.provideService(Clock.Clock, immediateZeroSleepClock),
            Effect.provideService(Scheduler.Scheduler, eagerScheduler),
          );
        yield* Deferred.await(recorder.firstWake);
        yield* timers.schedule({
          id: "wait-zero",
          runId: "run-1",
          deadlineAt: new Date(now + 1_000).toISOString(),
        });
        yield* TestClock.adjust(1_000);

        // Assert
        expect(recorder.wakes).toStrictEqual(["run-1", "run-1"]);
      }),
    ),
);

it.effect(
  "zero-delay wake that suspends before schedule returns from forkIn is not interrupted",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const scope = yield* Scope.Scope;
        const wakeStarted = yield* Deferred.make<void>();
        const allowWakeFinish = yield* Deferred.make<void>();
        const wakeFinished = yield* Deferred.make<void>();
        const timers = makeWaitTimers(scope, () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(wakeStarted, undefined);
            yield* Deferred.await(allowWakeFinish);
            yield* Deferred.succeed(wakeFinished, undefined);
          }),
        );
        const baseClock = yield* Clock.Clock;
        const immediateZeroSleepClock = makeImmediateZeroSleepClock(baseClock);
        const now = yield* baseClock.currentTimeMillis;

        // Act
        yield* timers
          .schedule({
            id: "wait-zero-async",
            runId: "run-1",
            deadlineAt: new Date(now).toISOString(),
          })
          .pipe(
            Effect.provideService(Clock.Clock, immediateZeroSleepClock),
            Effect.provideService(Scheduler.Scheduler, eagerScheduler),
          );
        yield* Deferred.await(wakeStarted);
        yield* Deferred.succeed(allowWakeFinish, undefined);
        yield* Deferred.await(wakeFinished);

        // Assert
        expect(yield* Deferred.isDone(wakeFinished)).toBe(true);
      }),
    ),
);

it.effect(
  "cancel racing an in-flight schedule prevents the stale schedule from firing or clobbering a replacement",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const scope = yield* Scope.Scope;
        const recorder = yield* makeWakeRecorder();
        const timers = makeWaitTimers(scope, recorder.wake);
        const baseClock = yield* Clock.Clock;
        const now = yield* baseClock.currentTimeMillis;
        const paused = yield* makePausedClock(baseClock);

        // Act
        const first = yield* Effect.forkChild(
          timers
            .schedule({
              id: "wait-1",
              runId: "run-stale",
              deadlineAt: new Date(now + 1_000).toISOString(),
            })
            .pipe(Effect.provideService(Clock.Clock, paused.clock)),
        );
        yield* Deferred.await(paused.entered);
        yield* timers.cancel("wait-1");
        yield* timers.schedule({
          id: "wait-1",
          runId: "run-fresh",
          deadlineAt: new Date(now + 2_000).toISOString(),
        });
        yield* Deferred.succeed(paused.release, undefined);
        yield* Fiber.join(first);
        yield* TestClock.adjust(1_000);
        const afterFirstSecond = [...recorder.wakes];
        yield* TestClock.adjust(1_000);

        // Assert
        expect(afterFirstSecond).toStrictEqual([]);
        expect(recorder.wakes).toStrictEqual(["run-fresh"]);
      }),
    ),
);

it.effect("a clock defect during schedule releases the reservation so a retry wakes", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // Arrange
      const scope = yield* Scope.Scope;
      const recorder = yield* makeWakeRecorder();
      const timers = makeWaitTimers(scope, recorder.wake);
      const baseClock = yield* Clock.Clock;
      const now = yield* baseClock.currentTimeMillis;
      const wait = {
        id: "wait-defect",
        runId: "run-1",
        deadlineAt: new Date(now + 1_000).toISOString(),
      };
      const defectClock = wrapClock(baseClock, {
        currentTimeMillis: Effect.die(new Error("clock defect")),
      });

      // Act
      const firstExit = yield* Effect.exit(
        timers.schedule(wait).pipe(Effect.provideService(Clock.Clock, defectClock)),
      );
      yield* timers.schedule(wait);
      yield* TestClock.adjust(1_000);

      // Assert
      expect(Exit.isFailure(firstExit)).toBe(true);
      expect(recorder.wakes).toStrictEqual(["run-1"]);
    }),
  ),
);

it.effect(
  "an interruption arriving during the post-clock yield never leaves a stale fiber-less reservation",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const scope = yield* Scope.Scope;
        const recorder = yield* makeWakeRecorder();
        const timers = makeWaitTimers(scope, recorder.wake);
        const baseClock = yield* Clock.Clock;
        const baseScheduler = yield* Scheduler.Scheduler;
        const now = yield* baseClock.currentTimeMillis;
        const wait = {
          id: "wait-interrupt-gap",
          runId: "run-1",
          deadlineAt: new Date(now + 1_000).toISOString(),
        };
        const gap = yield* makePostClockGapHarness(baseClock, baseScheduler, 4);

        // Act
        const first = yield* Effect.forkChild(
          timers
            .schedule(wait)
            .pipe(
              Effect.provideService(Clock.Clock, gap.clock),
              Effect.provideService(Scheduler.Scheduler, gap.scheduler),
            ),
        );
        yield* Deferred.await(gap.gapReached);
        const interrupting = yield* Effect.forkChild(Fiber.interrupt(first));
        yield* Deferred.succeed(gap.releaseGap, undefined);
        yield* Fiber.join(interrupting);
        yield* Fiber.await(first);
        yield* timers.schedule(wait);
        yield* TestClock.adjust(1_000);

        // Assert
        expect(recorder.wakes).toStrictEqual(["run-1"]);
      }),
    ),
);

it.effect(
  "interrupting schedule during Clock.currentTimeMillis releases the reservation so a retry wakes",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const scope = yield* Scope.Scope;
        const recorder = yield* makeWakeRecorder();
        const timers = makeWaitTimers(scope, recorder.wake);
        const baseClock = yield* Clock.Clock;
        const now = yield* baseClock.currentTimeMillis;
        const wait = {
          id: "wait-interrupt-clock",
          runId: "run-1",
          deadlineAt: new Date(now + 1_000).toISOString(),
        };
        const paused = yield* makePausedClock(baseClock);

        // Act
        const first = yield* Effect.forkChild(
          timers.schedule(wait).pipe(Effect.provideService(Clock.Clock, paused.clock)),
        );
        yield* Deferred.await(paused.entered);
        yield* Fiber.interrupt(first);
        const firstExit = yield* Fiber.await(first);
        yield* timers.schedule(wait);
        yield* TestClock.adjust(1_000);

        // Assert
        expect(Exit.hasInterrupts(firstExit)).toBe(true);
        expect(recorder.wakes).toStrictEqual(["run-1"]);
      }),
    ),
);

it.effect("cancel interrupts a scheduled timer fiber before its deadline", () =>
  Effect.scoped(
    Effect.gen(function* () {
      // Arrange
      const scope = yield* Scope.Scope;
      const recorder = yield* makeWakeRecorder();
      const timers = makeWaitTimers(scope, recorder.wake);
      const baseClock = yield* Clock.Clock;
      const now = yield* baseClock.currentTimeMillis;
      const wait = {
        id: "wait-cancel-live",
        runId: "run-1",
        deadlineAt: new Date(now + 1_000).toISOString(),
      };

      // Act
      yield* timers.schedule(wait);
      yield* timers.cancel(wait.id);
      yield* TestClock.adjust(1_000);

      // Assert
      expect(recorder.wakes).toStrictEqual([]);
    }),
  ),
);
