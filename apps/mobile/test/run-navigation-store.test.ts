import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { PairingScope } from "../src/access/pairing-scope.ts";
import { RunNavigationStore } from "../src/runs/run-navigation-store.ts";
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

await test("a pairing change drops the previous server's Runs and its refresh window", async () => {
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

await test("a load started under a superseded pairing neither publishes nor blocks the new one", async () => {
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

await test("a failure from a superseded pairing is not shown on the new one", async () => {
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
