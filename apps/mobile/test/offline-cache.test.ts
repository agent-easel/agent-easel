import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { PairingScope } from "../src/access/pairing-scope.ts";
import { OfflineCache } from "../src/access/offline-cache.ts";
import { PhoneStorage, pairedWith } from "./support/phone-storage.ts";

const settled = () => new Promise((resolve) => setImmediate(resolve));

const AT = "2026-12-07T14:02:00.000Z";
const LATER = "2026-12-07T14:09:00.000Z";

function phone(fingerprint: string | null = "AA", record = "pairing-1") {
  const storage = new PhoneStorage();
  const pairing = pairedWith(fingerprint, record);
  const scope = new PairingScope();
  const open = () => new OfflineCache({ local: storage, pairing, scope });
  return { storage, pairing, scope, open };
}

test("the last answer and its refresh time survive a restart of the app", async () => {
  // Arrange
  const { open } = phone();
  await open().write("runs", [{ id: "run-1" }], AT);

  // Act
  const restarted = await open().read<{ id: string }[]>("runs");

  // Assert
  assert.deepEqual(restarted, { data: [{ id: "run-1" }], fetchedAt: AT });
});

test("another server's answers are never shown", async () => {
  // Arrange
  const { open, pairing } = phone("AA");
  await open().write("runs", ["old server"], AT);

  // Act
  pairing.pairWith("BB", "pairing-1");

  // Assert
  assert.equal(await open().read("runs"), undefined);
});

test("a new pairing with the same server does not inherit the previous pairing's answers", async () => {
  // Arrange
  const { open, pairing } = phone("AA", "pairing-1");
  await open().write("runs", ["first pairing"], AT);

  // Act
  pairing.pairWith("AA", "pairing-2");

  // Assert
  assert.equal(await open().read("runs"), undefined);
});

test("leaving a pairing erases what it cached, even if the same pairing returns", async () => {
  // Arrange
  const { open, pairing, scope } = phone("AA", "pairing-1");
  await open().write("runs", ["kept"], AT);
  const cache = open();
  pairing.pairWith(null);
  scope.advance();
  await settled();
  await settled();

  // Act
  pairing.pairWith("AA", "pairing-1");

  // Assert
  assert.equal(await cache.read("runs"), undefined);
  assert.equal(await open().read("runs"), undefined);
});

test("an answer that arrives after the pairing changed is not stored", async () => {
  // Arrange
  const { open, scope } = phone();
  const cache = open();

  // Act
  const late = cache.write("runs", ["stale"], AT);
  scope.advance();
  await late;

  // Assert
  assert.equal(await open().read("runs"), undefined);
});

test("each entry keeps its own refresh time", async () => {
  // Arrange
  const { open } = phone();
  const cache = open();
  await cache.write("runs", [], AT);
  await cache.write("library", {}, LATER);

  // Act
  const runs = await cache.read("runs");
  const library = await cache.read("library");

  // Assert
  assert.equal(runs?.fetchedAt, AT);
  assert.equal(library?.fetchedAt, LATER);
});

test("only the most recently refreshed Run details are kept", async () => {
  // Arrange
  const { open } = phone();
  const cache = open();
  await Promise.all(
    Array.from({ length: 12 }, (_, n) =>
      cache.write(
        `detail:run-${String(n)}`,
        { n },
        new Date(Date.UTC(2026, 11, 7, 10, n)).toISOString(),
      ),
    ),
  );

  // Act
  const oldest = await open().read("detail:run-0");
  const newest = await open().read("detail:run-11");

  // Assert
  assert.equal(oldest, undefined);
  assert.deepEqual(newest?.data, { n: 11 });
});

test("unreadable stored data is treated as nothing cached", async () => {
  // Arrange
  const { open, storage } = phone();
  await open().write("runs", [], AT);
  [...storage.values.keys()].forEach((key) => storage.values.set(key, "{not json"));

  // Act
  const read = await open().read("runs");

  // Assert
  assert.equal(read, undefined);
});

test("an unchanged answer is not rewritten on every refresh", async () => {
  // Arrange
  const { open, storage } = phone();
  const cache = open();
  await cache.write("runs", ["same"], AT);
  const [key = ""] = [...storage.values.keys()];
  const stored = storage.values.get(key);

  // Act
  await cache.write("runs", ["same"], "2026-12-07T14:02:05.000Z");

  // Assert
  assert.equal(storage.values.get(key), stored);
});

test("an unchanged answer is rewritten once its stored refresh time is a minute old", async () => {
  // Arrange
  const { open } = phone();
  const cache = open();
  await cache.write("runs", ["same"], AT);

  // Act
  await cache.write("runs", ["same"], LATER);

  // Assert
  assert.equal((await open().read("runs"))?.fetchedAt, LATER);
});

test("a changed answer rewrites its own entry and leaves the others untouched", async () => {
  // Arrange
  const { open, storage } = phone();
  const cache = open();
  await cache.write("library", { flows: ["large"] }, AT);
  await cache.write("runs", ["old"], AT);
  storage.written.length = 0;

  // Act
  await cache.write("runs", ["new"], LATER);

  // Assert
  assert.equal(storage.written.filter((text) => text.includes("large")).length, 0);
  assert.deepEqual((await open().read("runs"))?.data, ["new"]);
  assert.deepEqual((await open().read("library"))?.data, { flows: ["large"] });
});

test("leaving a pairing keeps none of its answers in the phone's storage", async () => {
  // Arrange
  const { open, pairing, scope, storage } = phone();
  const cache = open();
  await cache.write("runs", ["secret Run"], AT);
  await cache.write("detail:run-1", { title: "secret detail" }, AT);

  // Act
  pairing.pairWith(null);
  scope.advance();
  await cache.read("runs");

  // Assert
  assert.deepEqual(
    [...storage.values.values()].filter((text) => text !== ""),
    [],
  );
});

test("a Run detail beyond the most recent eight is erased from the phone's storage", async () => {
  // Arrange
  const { open, storage } = phone();
  const cache = open();

  // Act
  await Promise.all(
    Array.from({ length: 9 }, (_, n) =>
      cache.write(
        `detail:run-${String(n)}`,
        { title: `Run ${String(n)}` },
        new Date(Date.UTC(2026, 11, 7, 10, n)).toISOString(),
      ),
    ),
  );

  // Assert
  assert.equal([...storage.values.values()].filter((text) => text.includes("Run 0")).length, 0);
  assert.equal([...storage.values.values()].filter((text) => text.includes("Run 1")).length, 1);
});
