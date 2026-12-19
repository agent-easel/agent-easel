import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { latestSetMemo } from "../src/latest-set-memo.ts";

const counting = () => {
  const loads: string[] = [];
  const load = (key: string) =>
    Effect.sync(() => {
      loads.push(key);
      return { key };
    });
  return { loads, load };
};

it.effect("a key requested again while still in the latest set is reused without loading", () =>
  Effect.gen(function* () {
    // Arrange
    const { loads, load } = counting();
    const memo = latestSetMemo<string, { key: string }>();
    const first = yield* memo(["active", "shared"], load);

    // Act
    const second = yield* memo(["shared", "active", "new"], load);

    // Assert
    expect(loads).toStrictEqual(["active", "shared", "new"]);
    expect(second.get("active")).toBe(first.get("active"));
    expect(second.get("shared")).toBe(first.get("shared"));
    expect([...second.keys()]).toStrictEqual(["shared", "active", "new"]);
  }),
);

it.effect("a key left out of a request is released and loaded afresh when it returns", () =>
  Effect.gen(function* () {
    // Arrange
    const { loads, load } = counting();
    const memo = latestSetMemo<string, { key: string }>();
    const first = yield* memo(["archived", "active"], load);
    yield* memo(["active"], load);

    // Act
    const reopened = yield* memo(["archived", "active"], load);

    // Assert
    expect(loads).toStrictEqual(["archived", "active", "archived"]);
    expect(reopened.get("archived")).not.toBe(first.get("archived"));
    expect(reopened.get("active")).toBe(first.get("active"));
  }),
);

it.effect("an empty request releases every key", () =>
  Effect.gen(function* () {
    // Arrange
    const { loads, load } = counting();
    const memo = latestSetMemo<string, { key: string }>();
    yield* memo(["a", "b"], load);

    // Act
    const empty = yield* memo([], load);
    yield* memo(["a", "b"], load);

    // Assert
    expect(empty.size).toBe(0);
    expect(loads).toStrictEqual(["a", "b", "a", "b"]);
  }),
);

it.effect("repeated cycles over distinct keys retain only the latest set", () =>
  Effect.gen(function* () {
    // Arrange
    const { loads, load } = counting();
    const memo = latestSetMemo<string, { key: string }>();
    const cycles = Array.from({ length: 50 }, (_, cycle) => ["active", `revision-${cycle}`]);

    // Act
    const sizes = yield* Effect.forEach(cycles, (keys) =>
      memo(keys, load).pipe(Effect.map((kept) => kept.size)),
    );
    const again = yield* memo(["active", "revision-0", "revision-49"], load);

    // Assert
    expect(new Set(sizes)).toStrictEqual(new Set([2]));
    expect(loads.filter((key) => key === "active")).toHaveLength(1);
    expect(loads.slice(-1)).toStrictEqual(["revision-0"]);
    expect([...again.keys()]).toStrictEqual(["active", "revision-0", "revision-49"]);
  }),
);

it.effect("a failed load keeps the previously retained set", () =>
  Effect.gen(function* () {
    // Arrange
    const { loads, load } = counting();
    const memo = latestSetMemo<string, { key: string }>();
    const first = yield* memo(["kept"], load);
    const failing = () => Effect.fail("unreadable" as const);

    // Act
    const failed = yield* Effect.flip(memo(["kept", "broken"], failing));
    const after = yield* memo(["kept"], load);

    // Assert
    expect(failed).toBe("unreadable");
    expect(after.get("kept")).toBe(first.get("kept"));
    expect(loads).toStrictEqual(["kept"]);
  }),
);
