import assert from "node:assert/strict";
import { test } from "node:test";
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

await test("the last answer and its refresh time survive a restart of the app", async () => {
  // Arrange
  const { open } = phone();
  await open().write("runs", [{ id: "run-1" }], AT);

  // Act
  const restarted = await open().read<{ id: string }[]>("runs");

  // Assert
  assert.deepEqual(restarted, { data: [{ id: "run-1" }], fetchedAt: AT });
});

await test("another server's answers are never shown", async () => {
  // Arrange
  const { open, pairing } = phone("AA");
  await open().write("runs", ["old server"], AT);

  // Act
  pairing.pairWith("BB", "pairing-1");

  // Assert
  assert.equal(await open().read("runs"), undefined);
});

await test("a new pairing with the same server does not inherit the previous pairing's answers", async () => {
  // Arrange
  const { open, pairing } = phone("AA", "pairing-1");
  await open().write("runs", ["first pairing"], AT);

  // Act
  pairing.pairWith("AA", "pairing-2");

  // Assert
  assert.equal(await open().read("runs"), undefined);
});

await test("leaving a pairing erases what it cached, even if the same pairing returns", async () => {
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

await test("an answer that arrives after the pairing changed is not stored", async () => {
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

await test("each entry keeps its own refresh time", async () => {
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

await test("only the most recently refreshed Run details are kept", async () => {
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

await test("unreadable stored data is treated as nothing cached", async () => {
  // Arrange
  const { open, storage } = phone();
  await open().write("runs", [], AT);
  [...storage.values.keys()].forEach((key) => storage.values.set(key, "{not json"));

  // Act
  const read = await open().read("runs");

  // Assert
  assert.equal(read, undefined);
});

await test("an unchanged answer is not rewritten on every refresh", async () => {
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

await test("an unchanged answer is rewritten once its stored refresh time is a minute old", async () => {
  // Arrange
  const { open } = phone();
  const cache = open();
  await cache.write("runs", ["same"], AT);

  // Act
  await cache.write("runs", ["same"], LATER);

  // Assert
  assert.equal((await open().read("runs"))?.fetchedAt, LATER);
});
