import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { FlowDraft, FactoryProject, ProjectCatalog } from "@agent-easel/contracts";
import {
  bridgeServerAccess,
  type BridgeHost,
  type BridgeRequest,
} from "../src/access/native-bridge.ts";
import { loadStartCatalog } from "../src/runs/start-catalog.ts";
import {
  UnusableImage,
  readStagedImage,
  restageRunImage,
  stageChosenImage,
} from "../src/runs/start-images.ts";

const at = { x: 0, y: 0 };

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
]);

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const bytesOf = (text: string) => Uint8Array.from(Buffer.from(text, "base64"));
const named = (path: string) => path.split("/").pop() ?? "";
const encoder = new TextEncoder();
const plain = (status: number, result: unknown) =>
  Promise.resolve({ status, body: JSON.stringify(result) });
const wrapped = (status: number, result: unknown) =>
  Promise.resolve({ status, body: base64(encoder.encode(JSON.stringify(result))) });
const granted = <T>(value: T) => ({ ok: true, value });
const rejected = (code: string, message: string) => ({
  ok: false,
  error: { code, message, issues: [] },
});

class StartBridge implements BridgeHost {
  readonly deviceLabel = "iPhone 17";
  readonly platform = "ios" as const;
  readonly plain: BridgeRequest[] = [];
  readonly binary: BridgeRequest[] = [];
  readonly received = new Map<string, Uint8Array>();
  flows: readonly FlowDraft[] = [];
  catalog: ProjectCatalog = { projects: [], selectedProjectId: null, problem: null };

  presentedFingerprint(): Promise<string> {
    return Promise.resolve("fingerprint");
  }

  stored() {
    return Promise.resolve({
      origins: ["https://host.internal:8788"],
      fingerprint: "fingerprint",
      record: "record",
    });
  }

  updateRecord(): Promise<boolean> {
    return Promise.resolve(true);
  }

  forget(): Promise<void> {
    return Promise.resolve();
  }

  send(request: BridgeRequest) {
    this.plain.push(request);
    if (request.path === "/api/flows") return plain(200, granted(this.flows));
    if (request.path === "/api/projects") return plain(200, granted(this.catalog));
    return plain(422, rejected("image_size", "Images must be 1 byte to 10 MiB."));
  }

  sendBinary(request: BridgeRequest, body: string) {
    this.binary.push(request);
    return request.method === "PUT" ? this.store(request, body) : this.read(request);
  }

  private store(request: BridgeRequest, body: string) {
    const sha256 = named(request.path);
    const bytes = bytesOf(body);
    if (digest(bytes) !== sha256)
      return wrapped(422, rejected("image_digest", "The image bytes do not match the digest."));
    this.received.set(sha256, bytes);
    return wrapped(200, granted({ sha256, mimeType: "image/png", sizeBytes: bytes.byteLength }));
  }

  private read(request: BridgeRequest) {
    const bytes = this.received.get(named(request.path));
    return bytes === undefined
      ? wrapped(404, rejected("image_missing", "No image is stored under that digest."))
      : Promise.resolve({ status: 200, body: base64(bytes) });
  }
}

const flow = (id: string, name: string, projectId: string | null, ready: boolean): FlowDraft => ({
  id,
  projectId,
  name,
  revision: 1,
  graph: {
    blocks: [],
    connections: [],
    flowInput: { targetBlockIds: [], position: at },
    finish: { endings: [], position: at },
  },
  workspace: { mode: "checkout" },
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  readiness: { ready, issues: [] },
});

const project = (
  id: string,
  title: string,
  availability: FactoryProject["availability"],
): FactoryProject => ({
  id,
  endpoint: "http://127.0.0.1:3773/mcp",
  environmentId: "env",
  projectId: `t3-${id}`,
  title,
  workspaceRoot: `/repos/${id}`,
  availability,
  observedAt: "2026-12-01T10:00:00.000Z",
});

const chosen = { name: "mock.png", sha256: digest(PNG), data: PNG };
const imageId = (sha256: string) => `/api/run-images/${sha256}`;

await test("the sheet is offered only Projects this computer can start a Run in", async () => {
  // Arrange
  const bridge = new StartBridge();
  const access = bridgeServerAccess(bridge);
  bridge.flows = [flow("flow-1", "Spec to Ship", null, true)];
  bridge.catalog = {
    projects: [
      project("atlas", "atlas", "available"),
      project("gone", "gone", "directory-unavailable"),
    ],
    selectedProjectId: "atlas",
    problem: null,
  };

  // Act
  const catalog = await loadStartCatalog(access);

  // Assert
  assert.deepEqual(catalog.projects, [{ id: "atlas", name: "atlas" }]);
  assert.equal(catalog.selectedProjectId, "atlas");
  assert.deepEqual(
    catalog.flows.map((offeredFlow) => offeredFlow.name),
    ["Spec to Ship"],
  );
});

await test("a chosen image crosses to the host as bytes under its own digest", async () => {
  // Arrange
  const bridge = new StartBridge();
  const access = bridgeServerAccess(bridge);

  // Act
  const staged = await stageChosenImage(access, chosen, "image-1");

  // Assert
  assert.deepEqual(staged, {
    imageId: "image-1",
    sha256: digest(PNG),
    name: "mock.png",
    mimeType: "image/png",
    sizeBytes: PNG.byteLength,
  });
  assert.deepEqual(bridge.received.get(digest(PNG)), PNG);
  assert.deepEqual(
    bridge.binary.map((request) => [request.method, request.credential]),
    [["PUT", "attach"]],
  );
  assert.equal(bridge.binary[0]?.path, imageId(digest(PNG)));
});

await test("image bytes never travel on the plain request bridge", async () => {
  // Arrange
  const bridge = new StartBridge();
  const access = bridgeServerAccess(bridge);

  // Act
  await stageChosenImage(access, chosen, "image-1");

  // Assert
  assert.deepEqual(
    bridge.plain.filter((request) => request.path === imageId(digest(PNG))),
    [],
  );
});

await test("bytes that are not a picture the host takes never leave the phone", async () => {
  // Arrange
  const bridge = new StartBridge();
  const access = bridgeServerAccess(bridge);
  const notes = { name: "notes.txt", sha256: digest(PNG), data: new Uint8Array([1, 2, 3, 4]) };

  // Act
  const refusedCall = stageChosenImage(access, notes, "image-1");

  // Assert
  await assert.rejects(() => refusedCall, UnusableImage);
  assert.deepEqual(bridge.plain, []);
  assert.deepEqual(bridge.binary, []);
});

await test("starting again puts a Run's own bytes back on the host under the same digest", async () => {
  // Arrange
  const bridge = new StartBridge();
  const access = bridgeServerAccess(bridge);
  const staged = await stageChosenImage(access, chosen, "image-1");
  bridge.binary.length = 0;

  // Act
  const again = await restageRunImage(access, staged);

  // Assert
  assert.deepEqual(again, staged);
  assert.deepEqual(
    bridge.binary.map((request) => request.method),
    ["GET", "PUT"],
  );
  assert.deepEqual(bridge.received.get(digest(PNG)), PNG);
  assert.deepEqual([...(await readStagedImage(access, digest(PNG)))], [...PNG]);
});
