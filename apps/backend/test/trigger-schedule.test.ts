import { assert, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { TriggerDefinition } from "@agent-easel/contracts";
import { makeTriggerSchedule } from "../src/triggers/trigger-schedule.ts";
import {
  checkingWorld,
  scheduledWorld,
  startedIssues,
  studioTrigger,
  triggerEdit,
} from "./support/triggers.ts";

const MINUTE = 60_000;
const INTERVAL = 5 * MINUTE;
const after = (time: string, milliseconds: number) =>
  new Date(Date.parse(time) + milliseconds).toISOString();

it.effect(
  "an enabled Trigger checks one interval after it was enabled and sets its next deadline one interval after that check",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* scheduledWorld(c);
      f.readyIssue(1, "Scheduled");
      const checked = studioTrigger(c, f.factory.live, f.trigger.id, (trigger) =>
        Boolean(trigger.latestCheck && trigger.nextCheckAt !== f.trigger.nextCheckAt),
      );

      // Act
      yield* TestClock.adjust(INTERVAL);

      // Assert
      const trigger = yield* Effect.promise(() => checked);
      expect(trigger.latestCheck).toMatchObject({
        checkedAt: after(f.trigger.updatedAt, INTERVAL),
        started: 1,
      });
      expect(trigger.nextCheckAt).toBe(after(trigger.latestCheck!.checkedAt, INTERVAL));
      expect(
        yield* Effect.promise(() => startedIssues(f.world.factory, f.project.id)),
      ).toStrictEqual([1]);
    }),
);

it.effect(
  "a restart after several missed deadlines runs one overdue check and schedules the next one interval after it",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* scheduledWorld(c);
      f.readyIssue(1, "Waited through the downtime");
      yield* f.close;
      yield* TestClock.adjust(3 * INTERVAL + MINUTE);

      // Act
      const recovered = yield* f.reopen;

      // Assert
      const trigger = yield* Effect.promise(() =>
        studioTrigger(
          c,
          recovered.live,
          f.trigger.id,
          (shown) => shown.nextCheckAt !== f.trigger.nextCheckAt,
        ),
      );
      expect(trigger.latestCheck).toMatchObject({
        checkedAt: after(f.trigger.updatedAt, 3 * INTERVAL + MINUTE),
        started: 1,
      });
      expect(trigger.nextCheckAt).toBe(after(trigger.latestCheck!.checkedAt, INTERVAL));
      expect(f.github.calls.filter((call) => call === "openIssues")).toHaveLength(1);
    }),
);

it.effect(
  "a scheduled check and a manual Run racing start each ready issue once within the free slots",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* scheduledWorld(c, { maxActiveRuns: 2 });
      f.readyIssue(1, "First");
      f.readyIssue(2, "Second");
      f.readyIssue(3, "Third");
      const scheduled = studioTrigger(
        c,
        f.factory.live,
        f.trigger.id,
        (trigger) => trigger.nextCheckAt !== f.trigger.nextCheckAt,
      );

      // Act
      const [, manual] = yield* Effect.all(
        [TestClock.adjust(INTERVAL), f.factory.runTrigger(f.trigger.id, {})],
        {
          concurrency: "unbounded",
        },
      );

      // Assert
      assert(manual.ok);
      yield* Effect.promise(() => scheduled);
      expect(f.github.calls.filter((call) => call === "openIssues")).toHaveLength(2);
      expect(
        yield* Effect.promise(() => startedIssues(f.world.factory, f.project.id)),
      ).toStrictEqual([1, 2]);
    }),
);

it.effect(
  "with its schedule off an enabled Trigger has no deadline and never checks by itself",
  (c) =>
    Effect.gen(function* () {
      // Arrange
      const f = yield* scheduledWorld(c, { schedule: { enabled: false, intervalMinutes: 5 } });
      f.readyIssue(1, "Waits for Run");

      // Act
      yield* TestClock.adjust(12 * INTERVAL);

      // Assert
      const trigger = yield* f.factory.getTrigger(f.trigger.id);
      assert(trigger.ok);
      expect(trigger.value).toMatchObject({ enabled: true, nextCheckAt: null, latestCheck: null });
      expect(f.github.calls).toStrictEqual([]);
    }),
);

it.effect("a disabled Trigger has no deadline and never checks by itself", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* scheduledWorld(c);
    f.readyIssue(1, "Waits for enable");
    assert((yield* f.factory.setTriggerEnabled(f.trigger.id, { enabled: false })).ok);

    // Act
    yield* TestClock.adjust(12 * INTERVAL);

    // Assert
    const trigger = yield* f.factory.getTrigger(f.trigger.id);
    assert(trigger.ok);
    expect(trigger.value).toMatchObject({ enabled: false, nextCheckAt: null, latestCheck: null });
    expect(f.github.calls).toStrictEqual([]);
  }),
);

it.effect("a removed Trigger's deadline never checks", (c) =>
  Effect.gen(function* () {
    // Arrange
    const f = yield* scheduledWorld(c);
    f.readyIssue(1, "Removed before its check");
    assert((yield* f.factory.removeTrigger(f.trigger.id)).ok);

    // Act
    yield* TestClock.adjust(12 * INTERVAL);

    // Assert
    expect(f.github.calls).toStrictEqual([]);
    expect(yield* Effect.promise(() => startedIssues(f.world.factory, f.project.id))).toStrictEqual(
      [],
    );
  }),
);

it("a Trigger with its schedule off checks when asked to Run", async (c) => {
  // Arrange
  const world = await checkingWorld(c, { schedule: { enabled: false, intervalMinutes: 5 } });
  world.readyIssue(1, "On demand");

  // Act
  const checked = await world.f.runTrigger(world.trigger.id, {});

  // Assert
  assert(checked.ok);
  expect(checked.value.latestCheck).toMatchObject({ started: 1 });
  expect(await startedIssues(world.f, world.project.id)).toStrictEqual([1]);
});

it("a new interval moves the next check to one new interval after the save", async (c) => {
  // Arrange
  const world = await checkingWorld(c, { schedule: { enabled: true, intervalMinutes: 24 * 60 } });

  // Act
  const saved = await world.f.updateTrigger(
    world.trigger.id,
    triggerEdit(world.trigger, { schedule: { enabled: true, intervalMinutes: 5 } }),
  );

  // Assert
  assert(saved.ok);
  expect(saved.value.trigger.nextCheckAt).toBe(after(saved.value.trigger.updatedAt, INTERVAL));
});

const scheduledTrigger = (nextCheckAt: string | null): TriggerDefinition => ({
  id: "trigger-1",
  kind: "github_issues",
  name: "Ready issues",
  enabled: true,
  projectId: "project-1",
  flowId: "flow-1",
  schedule: { enabled: true, intervalMinutes: 5 },
  maxActiveRuns: 2,
  revision: 1,
  nextCheckAt,
  latestCheck: null,
  error: null,
  github: {
    repository: {
      host: "github.com",
      nodeId: "R_1",
      nameWithOwner: "owner/repo",
    },
    query: "label:factory:ready author:@me",
    readyLabel: "factory:ready",
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const yieldingClock = (base: Clock.Clock): Clock.Clock => ({
  currentTimeMillisUnsafe: () => base.currentTimeMillisUnsafe(),
  currentTimeMillis: Effect.yieldNow.pipe(Effect.andThen(base.currentTimeMillis)),
  monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: base.monotonicTimeNanos,
  currentTimeNanosUnsafe: () => base.currentTimeNanosUnsafe(),
  currentTimeNanos: base.currentTimeNanos,
  sleep: (duration) => base.sleep(duration),
});

it.effect(
  "concurrent follow() calls leave at most one cancellable sleeping fiber per Trigger",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        let readCalls = 0;
        const schedule = yield* makeTriggerSchedule({
          readTrigger: () =>
            Effect.sync(() => {
              readCalls += 1;
              return undefined;
            }),
          checkOnSchedule: () => Effect.succeed(undefined),
        });
        yield* schedule.start([]);
        const clock = yieldingClock(yield* Clock.Clock);
        const now = yield* Clock.currentTimeMillis;
        const trigger = scheduledTrigger(new Date(now + INTERVAL).toISOString());

        // Act
        yield* Effect.all(
          [schedule.follow(trigger.id, trigger), schedule.follow(trigger.id, trigger)],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Clock.Clock, clock));
        yield* schedule.follow(trigger.id, undefined);
        yield* TestClock.adjust(INTERVAL);
        const readsAfterDisarm = readCalls;

        const nextNow = yield* Clock.currentTimeMillis;
        const nextTrigger = scheduledTrigger(new Date(nextNow + INTERVAL).toISOString());
        yield* Effect.all(
          [
            schedule.follow(nextTrigger.id, nextTrigger),
            schedule.follow(nextTrigger.id, nextTrigger),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Clock.Clock, clock));
        yield* TestClock.adjust(INTERVAL);

        // Assert
        expect(readsAfterDisarm).toBe(0);
        expect(readCalls).toBe(1);
      }),
    ),
);

it.effect(
  "concurrent wake() fibers never run checkOnSchedule() concurrently for the same Trigger",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const firstReadEntered = yield* Deferred.make<void>();
        const releaseReads = yield* Deferred.make<void>();
        const firstCheckEntered = yield* Deferred.make<void>();
        const releaseChecks = yield* Deferred.make<void>();

        let activeChecks = 0;
        let maxConcurrentChecks = 0;
        let totalChecks = 0;

        const now = yield* Clock.currentTimeMillis;
        const dueTrigger = scheduledTrigger(new Date(now).toISOString());
        const nextTrigger = scheduledTrigger(new Date(now + INTERVAL).toISOString());
        let current = dueTrigger;

        const schedule = yield* makeTriggerSchedule({
          readTrigger: () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(firstReadEntered, undefined);
              yield* Deferred.await(releaseReads);
              return current;
            }),
          checkOnSchedule: () =>
            Effect.gen(function* () {
              totalChecks += 1;
              activeChecks += 1;
              maxConcurrentChecks = Math.max(maxConcurrentChecks, activeChecks);
              yield* Deferred.succeed(firstCheckEntered, undefined);
              yield* Deferred.await(releaseChecks);
              current = nextTrigger;
              activeChecks -= 1;
              return nextTrigger;
            }),
        });
        yield* schedule.start([]);

        // Act
        yield* schedule.follow(dueTrigger.id, dueTrigger);
        yield* TestClock.adjust(0);
        yield* Deferred.await(firstReadEntered);

        yield* schedule.follow(dueTrigger.id, dueTrigger);
        yield* TestClock.adjust(0);

        yield* Deferred.succeed(releaseReads, undefined);
        yield* Deferred.await(firstCheckEntered);
        yield* Effect.yieldNow;
        yield* Deferred.succeed(releaseChecks, undefined);
        yield* TestClock.adjust(0);

        // Assert
        expect(maxConcurrentChecks).toBe(1);
        expect(totalChecks).toBe(1);
      }),
    ),
);

it.effect(
  "a follow() arriving while wake() reads a disabled Trigger still arms the new deadline",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        // Arrange
        const readEntered = yield* Deferred.make<void>();
        const releaseRead = yield* Deferred.make<void>();
        const now = yield* Clock.currentTimeMillis;
        const dueTrigger = scheduledTrigger(new Date(now).toISOString());
        const reenabledTrigger = scheduledTrigger(new Date(now + INTERVAL).toISOString());
        const reads = [
          Deferred.succeed(readEntered, undefined).pipe(
            Effect.andThen(Deferred.await(releaseRead)),
            Effect.as({ ...dueTrigger, enabled: false, nextCheckAt: null }),
          ),
          Effect.succeed(reenabledTrigger),
        ];
        let checks = 0;

        const schedule = yield* makeTriggerSchedule({
          readTrigger: () => reads.shift() ?? Effect.succeed(reenabledTrigger),
          checkOnSchedule: () =>
            Effect.sync(() => {
              checks += 1;
              return undefined;
            }),
        });
        yield* schedule.start([]);

        // Act
        yield* schedule.follow(dueTrigger.id, dueTrigger);
        yield* TestClock.adjust(0);
        yield* Deferred.await(readEntered);

        yield* schedule.follow(reenabledTrigger.id, reenabledTrigger);
        yield* Deferred.succeed(releaseRead, undefined);
        yield* Effect.yieldNow;
        yield* TestClock.adjust(INTERVAL);

        // Assert
        expect(checks).toBe(1);
      }),
    ),
);
