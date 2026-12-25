import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { runOperations, type RunNavigationEntry } from "@agent-easel/contracts";
import { callPaired } from "../src/access/paired-client.ts";
import type { PinnedRequest, ServerAccess } from "../src/access/server-access.ts";
import { pairedWith } from "./support/phone-storage.ts";
import { runRow } from "./support/run-navigation.ts";

const unused = () => Promise.reject(new Error("This test never asks for it."));

function taggingServer(tagged = true) {
  const pairing = pairedWith("AA", "pairing-1");
  const asked: (string | undefined)[] = [];
  const state = { rows: [runRow({ id: "run-1" })] as readonly RunNavigationEntry[], tag: '"1"' };
  const answer = (request: PinnedRequest) => {
    const holds = request.headers["if-none-match"];
    asked.push(holds);
    if (tagged && holds === state.tag) return { status: 304, body: "", etag: state.tag };
    const body = JSON.stringify({ ok: true, value: state.rows });
    return { status: 200, body, ...(tagged ? { etag: state.tag } : {}) };
  };
  const access: ServerAccess = {
    deviceLabel: "iPhone 17",
    platform: "ios",
    presentedFingerprint: unused,
    send: (request) => Promise.resolve(answer(request)),
    sendBytes: unused,
    stored: () => pairing.stored(),
    updateRecord: unused,
    forget: unused,
  };
  const read = () => callPaired(access, runOperations.listRunNavigation);
  return { pairing, asked, state, read };
}

test("an unchanged answer is the very value the phone already holds", async () => {
  // Arrange
  const { asked, read } = taggingServer();
  const first = await read();

  // Act
  const again = await read();

  // Assert
  assert.equal(again, first);
  assert.deepEqual(asked, [undefined, '"1"']);
});

test("a changed answer replaces the held one and its tag", async () => {
  // Arrange
  const { asked, state, read } = taggingServer();
  await read();
  state.rows = [runRow({ id: "run-2" })];
  state.tag = '"2"';

  // Act
  const changed = await read();
  const again = await read();

  // Assert
  assert.equal(changed[0]?.id, "run-2");
  assert.equal(again, changed);
  assert.deepEqual(asked, [undefined, '"1"', '"2"']);
});

test("a new pairing asks in full and never offers the previous pairing's tag", async () => {
  // Arrange
  const { pairing, asked, read } = taggingServer();
  const first = await read();

  // Act
  pairing.pairWith("AA", "pairing-2");
  const second = await read();

  // Assert
  assert.notEqual(second, first);
  assert.deepEqual(asked, [undefined, undefined]);
});

test("a server that sends no tags is read in full each time", async () => {
  // Arrange
  const { asked, read } = taggingServer(false);
  const first = await read();

  // Act
  const again = await read();

  // Assert
  assert.deepEqual(again, first);
  assert.deepEqual(asked, [undefined, undefined]);
});
