import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { OfflineCache } from "../src/access/offline-cache.ts";
import { PairingScope } from "../src/access/pairing-scope.ts";
import { AccessFailure } from "../src/access/server-access.ts";
import { RunNavigationStore } from "../src/runs/run-navigation-store.ts";
import { PhoneStorage, pairedWith } from "./support/phone-storage.ts";
import { runRow } from "./support/run-navigation.ts";

const settled = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve!: (rows: readonly RunNavigationEntry[]) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<readonly RunNavigationEntry[]>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("a pairing change drops the previous server's Runs and its refresh window", async () => {
  // Arrange
  const scope = new PairingScope();
  const calls: string[] = [];
  const store = new RunNavigationStore({
    scope,
    load: () => {
      calls.push("load");
      return Promise.resolve([runRow({ id: `run-${String(calls.length)}` })]);
    },
  });
  await store.refresh(true);
  assert.equal(store.snapshot().rows.length, 1);

  // Act
  scope.advance();
  const cleared = store.snapshot();
  await store.refresh();

  // Assert
  assert.deepEqual(
    { rows: cleared.rows, fetchedAt: cleared.fetchedAt, error: cleared.error },
    { rows: [], fetchedAt: null, error: null },
  );
  assert.deepEqual(
    store.snapshot().rows.map((row) => row.id),
    ["run-2"],
  );
});

test("a load started under a superseded pairing neither publishes nor blocks the new one", async () => {
  // Arrange
  const scope = new PairingScope();
  const first = deferred();
  const loads = [first.promise, Promise.resolve([runRow({ id: "new-server-run" })])];
  const store = new RunNavigationStore({ scope, load: () => loads.shift()! });
  const stale = store.refresh(true);
  await settled();

  // Act
  scope.advance();
  await store.refresh(true);
  first.resolve([runRow({ id: "old-server-run" })]);
  await stale;

  // Assert
  assert.deepEqual(
    store.snapshot().rows.map((row) => row.id),
    ["new-server-run"],
  );
});

test("a failure from a superseded pairing is not shown on the new one", async () => {
  // Arrange
  const scope = new PairingScope();
  const first = deferred();
  const loads = [first.promise, Promise.resolve([runRow({ id: "new-server-run" })])];
  const store = new RunNavigationStore({ scope, load: () => loads.shift()! });
  const stale = store.refresh(true);
  await settled();
  scope.advance();
  await store.refresh(true);

  // Act
  first.reject(new Error("The AgentEasel host revoked this client's access."));
  await stale;

  // Assert
  assert.equal(store.snapshot().error, null);
});

const AT = "2026-12-07T14:02:00.000Z";

function phone() {
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA", "pairing-1");
  const scope = new PairingScope();
  const cache = () => new OfflineCache({ local: storage, pairing, scope });
  const store = (load: () => Promise<readonly RunNavigationEntry[]>) =>
    new RunNavigationStore({ scope, load, cache: cache().slot("runs") });
  return { scope, cache, store, pairing };
}

const unreachable = () => Promise.reject(new AccessFailure("unreachable"));

test("an unreachable server keeps the last Runs and when they were refreshed, without an error", async () => {
  // Arrange
  const { store } = phone();
  const loads = [Promise.resolve([runRow({ id: "kept" })]), unreachable()];
  const runs = store(() => loads.shift()!);
  await runs.refresh(true);
  const refreshed = runs.snapshot().fetchedAt;

  // Act
  await runs.refresh(true);

  // Assert
  const shown = runs.snapshot();
  assert.deepEqual(
    shown.rows.map((row) => row.id),
    ["kept"],
  );
  assert.equal(shown.fetchedAt, refreshed);
  assert.equal(shown.error, null);
});

test("a restarted phone shows the cached Runs with their refresh time while the server is unreachable", async () => {
  // Arrange
  const { store } = phone();
  const before = store(() => Promise.resolve([runRow({ id: "cached" })]));
  await before.refresh(true);
  const refreshed = before.snapshot().fetchedAt;
  await settled();
  const restarted = store(unreachable);

  // Act
  await restarted.refresh(true);
  await settled();

  // Assert
  assert.deepEqual(
    restarted.snapshot().rows.map((row) => row.id),
    ["cached"],
  );
  assert.equal(restarted.snapshot().fetchedAt, refreshed);
});

test("cached Runs never replace what the server just answered", async () => {
  // Arrange
  const { cache, store } = phone();
  await cache().write("runs", [runRow({ id: "cached" })], AT);
  const runs = store(() => Promise.resolve([runRow({ id: "live" })]));

  // Act
  await runs.refresh(true);
  await settled();

  // Assert
  assert.deepEqual(
    runs.snapshot().rows.map((row) => row.id),
    ["live"],
  );
});

test("another pairing's cached Runs are not shown after the pairing changes", async () => {
  // Arrange
  const { cache, scope, store, pairing } = phone();
  await cache().write("runs", [runRow({ id: "cached" })], AT);
  const runs = store(unreachable);
  await runs.refresh(true);
  await settled();
  assert.equal(runs.snapshot().rows.length, 1);

  // Act
  pairing.pairWith("BB", "pairing-2");
  scope.advance();
  await settled();
  await settled();

  // Assert
  assert.deepEqual(runs.snapshot().rows, []);
});

test("a refusal still surfaces its message while the last Runs stay", async () => {
  // Arrange
  const { store } = phone();
  const loads = [
    Promise.resolve([runRow({ id: "kept" })]),
    Promise.reject(new Error("The AgentEasel host revoked this client's access.")),
  ];
  const runs = store(() => loads.shift()!);
  await runs.refresh(true);

  // Act
  await runs.refresh(true);

  // Assert
  assert.equal(runs.snapshot().error, "The AgentEasel host revoked this client's access.");
  assert.equal(runs.snapshot().rows.length, 1);
});

test("one refresh redraws the Runs once, and a server that stays away redraws nothing", async () => {
  // Arrange
  const { store } = phone();
  const loads = [
    Promise.resolve([runRow({ id: "kept" })]),
    Promise.resolve([runRow({ id: "kept" })]),
  ];
  const runs = store(() => loads.shift() ?? unreachable());
  await runs.refresh(true);
  let drawn = 0;
  runs.subscribe(() => drawn++);
  await runs.refresh(true);
  const refreshed = drawn;

  // Act
  await runs.refresh(true);

  // Assert
  assert.equal(refreshed, 1);
  assert.equal(drawn, refreshed);
});
