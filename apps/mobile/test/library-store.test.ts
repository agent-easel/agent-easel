import assert from "node:assert/strict";
import { test } from "vite-plus/test";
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

test("a restarted phone shows the cached Library, Flow definitions included, while offline", async () => {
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

test("a load that crosses a pairing change is stopped by its guard and shows nothing", async () => {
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
