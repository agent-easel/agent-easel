import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { makeLiveChanges, type LiveScope } from "../src/live-changes.ts";

const scopes = {
  navigation: { kind: "view", navigation: true, runIds: new Set<string>() },
  "open Run": { kind: "view", navigation: false, runIds: new Set(["run-1"]) },
  "another open Run": { kind: "view", navigation: false, runIds: new Set(["run-2"]) },
  "launch choices": { kind: "launchChoices" },
} satisfies Record<string, LiveScope>;

const hintedBy = (publish: (changes: ReturnType<typeof makeLiveChanges>) => void) =>
  Effect.gen(function* () {
    const changes = makeLiveChanges();
    const heard: string[] = [];
    yield* changes.onRunChanged((runId) => heard.push(runId));
    const watched = yield* Effect.forEach(Object.entries(scopes), ([name, scope]) =>
      Effect.map(changes.watch(scope), (dirty) => ({ name, dirty })),
    );
    publish(changes);
    return {
      scopes: watched.filter(({ dirty }) => dirty.isOpen()).map(({ name }) => name),
      runs: heard,
    };
  }).pipe(Effect.scoped);

it.effect(
  "a changed Run is read again by navigation, its open view and server-side listeners",
  () =>
    Effect.gen(function* () {
      // Act
      const hinted = yield* hintedBy((changes) => changes.runChanged("run-1"));

      // Assert
      expect(hinted).toStrictEqual({ scopes: ["navigation", "open Run"], runs: ["run-1"] });
    }),
);

it.effect("a Run observed as it already was is read again only by its open view", () =>
  Effect.gen(function* () {
    // Act
    const hinted = yield* hintedBy((changes) => changes.runObserved("run-1"));

    // Assert
    expect(hinted).toStrictEqual({ scopes: ["open Run"], runs: [] });
  }),
);

it.effect("Projects listed as they already were are read again only by launch choices", () =>
  Effect.gen(function* () {
    // Act
    const hinted = yield* hintedBy((changes) => changes.projectsObserved());

    // Assert
    expect(hinted).toStrictEqual({ scopes: ["launch choices"], runs: [] });
  }),
);
