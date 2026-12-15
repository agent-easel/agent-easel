import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { PairingScope } from "../src/access/pairing-scope.ts";
import { ImageBytesCache } from "../src/runs/image-bytes.ts";
import { canStartRun, startAvailableActions } from "../src/runs/start-availability.ts";

const settled = () => new Promise((resolve) => setImmediate(resolve));

const READY = {
  starting: false,
  projectId: "project",
  flowId: "flow",
  prompt: "Fix it",
  images: 0,
  reachable: true,
};

test("a ready sheet can start only while the server is reachable", () => {
  // Arrange
  const offline = { ...READY, reachable: false };

  // Act
  const online = canStartRun(READY);
  const unreachable = canStartRun(offline);

  // Assert
  assert.equal(online, true);
  assert.equal(unreachable, false);
});

test("an unready or busy sheet cannot start even when the server is reachable", () => {
  // Arrange
  const cases = [
    { ...READY, starting: true },
    { ...READY, projectId: "" },
    { ...READY, flowId: "" },
    { ...READY, prompt: "   " },
    { ...READY, images: 9 },
  ];

  // Act
  const answers = cases.map(canStartRun);

  // Assert
  assert.deepEqual(answers, [false, false, false, false, false]);
});

test("New Run in the header is disabled while unreachable and the other actions are untouched", () => {
  // Arrange
  const actions = [
    { id: "settings", label: "Settings" },
    { id: "new-run", label: "New Run" },
  ];

  // Act
  const unreachable = startAvailableActions(actions, false);
  const reachable = startAvailableActions(actions, true);

  // Assert
  assert.deepEqual(unreachable, [
    { id: "settings", label: "Settings" },
    { id: "new-run", label: "New Run", enabled: false },
  ]);
  assert.deepEqual(reachable, actions);
});

test("an image read once is served again without asking the server", async () => {
  // Arrange
  const cache = new ImageBytesCache(new PairingScope());
  let asked = 0;
  const load = () => {
    asked++;
    return Promise.resolve(new Uint8Array([1, 2, 3]));
  };
  await cache.read("sha-1", load);

  // Act
  const again = await cache.read("sha-1", () => Promise.reject(new Error("offline")));

  // Assert
  assert.deepEqual([...again], [1, 2, 3]);
  assert.equal(asked, 1);
});

test("a pairing change drops every cached image", async () => {
  // Arrange
  const scope = new PairingScope();
  const cache = new ImageBytesCache(scope);
  await cache.read("sha-1", () => Promise.resolve(new Uint8Array([1])));

  // Act
  scope.advance();

  // Assert
  await assert.rejects(
    cache.read("sha-1", () => Promise.reject(new Error("asked the new server"))),
    /asked the new server/,
  );
});

test("an image that arrives after the pairing changed is not kept for the new one", async () => {
  // Arrange
  const scope = new PairingScope();
  const cache = new ImageBytesCache(scope);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const late = cache.read("sha-1", async () => {
    await held;
    return new Uint8Array([9]);
  });
  await settled();
  scope.advance();

  // Act
  release();
  await late;

  // Assert
  await assert.rejects(
    cache.read("sha-1", () => Promise.reject(new Error("not kept"))),
    /not kept/,
  );
});

test("the oldest images are evicted once the cache holds more than its byte budget", async () => {
  // Arrange
  const cache = new ImageBytesCache(new PairingScope(), 10);
  await cache.read("old", () => Promise.resolve(new Uint8Array(6)));
  await cache.read("new", () => Promise.resolve(new Uint8Array(6)));

  // Act
  const kept = await cache.read("new", () => Promise.reject(new Error("evicted")));
  const evicted = cache.read("old", () => Promise.reject(new Error("evicted")));

  // Assert
  assert.equal(kept.length, 6);
  await assert.rejects(evicted, /evicted/);
});
