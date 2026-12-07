import assert from "node:assert/strict";
import { test } from "node:test";
import type { FlowDraft } from "@agent-easel/contracts";
import { OfflineCache } from "../src/access/offline-cache.ts";
import { PairingChanged, PairingScope } from "../src/access/pairing-scope.ts";
import { AccessFailure } from "../src/access/server-access.ts";
import { LibraryStore, type LibrarySnapshot } from "../src/library/library-store.ts";
import type { SerializedLibrary } from "../src/library/library-store.ts";
import { PhoneStorage, pairedWith } from "./support/phone-storage.ts";
import { agentBlock, draft, graph } from "./support/run-detail.ts";

const settled = () => new Promise((resolve) => setImmediate(resolve));

const review: FlowDraft = {
  ...draft("flow-review", "Review", graph([agentBlock("review", "Reviewer")])),
  projectId: null,
  readiness: { ready: true, issues: [] },
};

const library = (name = "Review"): LibrarySnapshot => ({
  flows: [{ id: "flow-review", name, meta: "1 Block", runs: "2 Runs" }],
  agents: [],
  flowDrafts: new Map([["flow-review", review]]),
  agentDefinitions: new Map(),
  capabilities: null,
  projects: [{ id: "project-1", title: "Atlas" }],
  selectedProjectId: "project-1",
});

function phone() {
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA", "pairing-1");
  const scope = new PairingScope();
  const slot = () =>
    new OfflineCache({ local: storage, pairing, scope }).slot<SerializedLibrary>("library");
  const reading = (load: (current: () => void) => Promise<LibrarySnapshot>) =>
    new LibraryStore({ scope, load, cache: slot() });
  return { scope, reading };
}

const unreachable = () => Promise.reject(new AccessFailure("unreachable"));

await test("a refresh publishes the Library with the time it was refreshed", async () => {
  // Arrange
  const { reading } = phone();
  const store = reading(() => Promise.resolve(library()));

  // Act
  await store.refresh();

  // Assert
  const shown = store.snapshot();
  assert.equal(shown.library?.flows[0]?.name, "Review");
  assert.ok(shown.fetchedAt !== null);
  assert.equal(shown.error, null);
});

await test("an unreachable server keeps the Library and when it was refreshed, without an error", async () => {
  // Arrange
  const { reading } = phone();
  const loads = [Promise.resolve(library()), unreachable()];
  const store = reading(() => loads.shift()!);
  await store.refresh();
  const shown = store.snapshot();

  // Act
  await store.refresh();

  // Assert
  assert.equal(store.snapshot().library, shown.library);
  assert.equal(store.snapshot().fetchedAt, shown.fetchedAt);
  assert.equal(store.snapshot().error, null);
});

await test("a restarted phone shows the cached Library, Flow definitions included, while offline", async () => {
  // Arrange
  const { reading } = phone();
  const first = reading(() => Promise.resolve(library()));
  await first.refresh();
  const refreshed = first.snapshot().fetchedAt;
  await settled();
  const restarted = reading(unreachable);

  // Act
  await restarted.refresh();
  await settled();

  // Assert
  const shown = restarted.snapshot();
  assert.equal(shown.fetchedAt, refreshed);
  assert.deepEqual(shown.library?.flowDrafts.get("flow-review"), review);
  assert.equal(shown.library?.flows[0]?.runs, "2 Runs");
});

await test("a refusal shows its message and keeps the Library", async () => {
  // Arrange
  const { reading } = phone();
  const loads = [Promise.resolve(library()), Promise.reject(new Error("Not approved."))];
  const store = reading(() => loads.shift()!);
  await store.refresh();

  // Act
  await store.refresh();

  // Assert
  assert.equal(store.snapshot().error, "Not approved.");
  assert.equal(store.snapshot().library?.flows.length, 1);
});

await test("a pairing change empties the Library and drops an answer still on its way", async () => {
  // Arrange
  const { reading, scope } = phone();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const store = reading(async () => {
    await held;
    return library();
  });
  const stale = store.refresh();
  await settled();

  // Act
  scope.advance();
  release();
  await stale;

  // Assert
  assert.deepEqual(store.snapshot(), {
    library: null,
    error: null,
    fetchedAt: null,
    refreshing: false,
  });
});

await test("a load that crosses a pairing change is stopped by its guard and shows nothing", async () => {
  // Arrange
  const { reading, scope } = phone();
  const store = reading((current) => {
    scope.advance();
    current();
    return Promise.resolve(library());
  });

  // Act
  await store.refresh();

  // Assert
  assert.equal(store.snapshot().library, null);
  assert.equal(store.snapshot().error, null);
  assert.ok(new PairingChanged() instanceof Error);
});
