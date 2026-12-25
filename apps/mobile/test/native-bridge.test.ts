import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  bridgeRequest,
  bridgeSend,
  bridgeSendBytes,
  type BridgeBytesResponse,
  type BridgeRequest,
  type DeviceBridge,
} from "../src/access/native-bridge.ts";
import type { PinnedRequest } from "../src/access/server-access.ts";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const encoder = new TextEncoder();

class Bridge implements DeviceBridge {
  readonly plain: BridgeRequest[] = [];
  readonly binary: { request: BridgeRequest; body?: ArrayBuffer }[] = [];
  reply = { status: 200, body: "" };
  bytesReply: BridgeBytesResponse = { status: 200, body: new ArrayBuffer(0) };

  send(request: BridgeRequest) {
    this.plain.push(request);
    return Promise.resolve(this.reply);
  }

  sendBinary(request: BridgeRequest, body?: ArrayBuffer) {
    this.binary.push({ request, ...(body ? { body } : {}) });
    return Promise.resolve(this.bytesReply);
  }
}

const request = (over: Partial<PinnedRequest>): PinnedRequest => ({
  origin: "https://host.internal:8788",
  fingerprint: "fingerprint",
  method: "GET",
  path: "/api/runs",
  headers: { accept: "application/json" },
  credential: "attach",
  ...over,
});

const replyWith = (bridge: Bridge, value: unknown) => {
  bridge.bytesReply = { status: 200, body: encoder.encode(JSON.stringify(value)).buffer };
};

test("a call with no image body stays on the plain request bridge", async () => {
  // Arrange
  const bridge = new Bridge();
  bridge.reply = { status: 200, body: '{"ok":true,"value":[]}' };

  // Act
  const reply = await bridgeSend(bridge, request({}));

  // Assert
  assert.equal(reply.body, '{"ok":true,"value":[]}');
  assert.equal(bridge.binary.length, 0);
  assert.equal(bridge.plain[0]?.path, "/api/runs");
});

test("an image body crosses as its own bytes and its reply reads as text", async () => {
  // Arrange
  const bridge = new Bridge();
  const inside = Uint8Array.from([0, ...PNG, 0]).subarray(1, PNG.length + 1);
  replyWith(bridge, { ok: true, value: { sha256: "a", mimeType: "image/png", sizeBytes: 8 } });

  // Act
  const reply = await bridgeSend(
    bridge,
    request({ method: "PUT", path: "/api/run-images/a", bodyBytes: inside }),
  );

  // Assert
  assert.deepEqual([...new Uint8Array(bridge.binary.at(0)!.body!)], [...PNG]);
  assert.deepEqual(JSON.parse(reply.body), {
    ok: true,
    value: { sha256: "a", mimeType: "image/png", sizeBytes: 8 },
  });
  assert.equal(bridge.plain.length, 0);
});

test("a bytes answer comes back as the bytes the server sent", async () => {
  // Arrange
  const bridge = new Bridge();
  bridge.bytesReply = { status: 200, body: Uint8Array.from(PNG).buffer };

  // Act
  const reply = await bridgeSendBytes(bridge, request({ path: "/api/run-images/a" }));

  // Assert
  assert.equal(reply.status, 200);
  assert.deepEqual([...reply.body], [...PNG]);
  assert.equal(bridge.binary[0]?.body, undefined);
});

test("the bridge carries the pairing store as plain fields, never as image bytes", async () => {
  // Arrange
  const staged = request({ bodyBytes: PNG, store: { origins: ["https://a"], record: "record" } });

  // Act
  const carried = bridgeRequest(staged);

  // Assert
  assert.deepEqual(carried.storeOrigins, ["https://a"]);
  assert.equal(carried.storeRecord, "record");
  assert.equal("bodyBytes" in carried, false);
});
