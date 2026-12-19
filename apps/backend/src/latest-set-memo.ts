import * as Effect from "effect/Effect";

export function latestSetMemo<K, V>() {
  let kept: ReadonlyMap<K, V> = new Map();
  return <E, R>(
    keys: Iterable<K>,
    load: (key: K) => Effect.Effect<V, E, R>,
  ): Effect.Effect<ReadonlyMap<K, V>, E, R> =>
    Effect.gen(function* () {
      const next: Map<K, V> = new Map();
      for (const key of keys) next.set(key, kept.has(key) ? kept.get(key)! : yield* load(key));
      kept = next;
      return next;
    });
}
