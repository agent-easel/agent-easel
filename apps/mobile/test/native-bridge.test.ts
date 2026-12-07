import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bridgeRequest,
  bridgeSend,
  bridgeSendBytes,
  type BridgeRequest,
  type DeviceBridge,
} from "../src/access/native-bridge.ts";
import { decodeBase64, encodeBase64 } from "../src/access/base64.ts";
import type { PinnedRequest } from "../src/access/server-access.ts";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const encoder = new TextEncoder();

class Bridge implements DeviceBridge {
  readonly plain: BridgeRequest[] = [];
  readonly binary: { request: BridgeRequest; body: string }[] = [];
  reply = { status: 200, body: "" };

  send(request: BridgeRequest) {
    this.plain.push(request);
    return Promise.resolve(this.reply);
  }

  sendBinary(request: BridgeRequest, body: string) {
    this.binary.push({ request, body });
    return Promise.resolve(this.reply);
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
  bridge.reply = { status: 200, body: encodeBase64(encoder.encode(JSON.stringify(value))) };
};

await test("a call with no image body stays on the plain request bridge", async () => {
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

await test("an image body crosses as the Base64 of its own bytes and its reply reads as text", async () => {
  // Arrange
  const bridge = new Bridge();
  replyWith(bridge, { ok: true, value: { sha256: "a", mimeType: "image/png", sizeBytes: 8 } });

  // Act
  const reply = await bridgeSend(
    bridge,
    request({ method: "PUT", path: "/api/run-images/a", bodyBytes: PNG }),
  );

  // Assert
  assert.deepEqual([...decodeBase64(bridge.binary[0]?.body ?? "")], [...PNG]);
  assert.deepEqual(JSON.parse(reply.body), {
    ok: true,
    value: { sha256: "a", mimeType: "image/png", sizeBytes: 8 },
  });
  assert.equal(bridge.plain.length, 0);
});

await test("a bytes answer comes back as the bytes behind their Base64 text", async () => {
  // Arrange
  const bridge = new Bridge();
  bridge.reply = { status: 200, body: encodeBase64(PNG) };

  // Act
  const reply = await bridgeSendBytes(bridge, request({ path: "/api/run-images/a" }));

  // Assert
  assert.equal(reply.status, 200);
  assert.deepEqual([...reply.body], [...PNG]);
  assert.equal(bridge.binary[0]?.body, "");
});

await test("the bridge carries the pairing store as plain fields, never as image bytes", async () => {
  // Arrange
  const staged = request({ bodyBytes: PNG, store: { origins: ["https://a"], record: "record" } });

  // Act
  const carried = bridgeRequest(staged);

  // Assert
  assert.deepEqual(carried.storeOrigins, ["https://a"]);
  assert.equal(carried.storeRecord, "record");
  assert.equal("bodyBytes" in carried, false);
});
