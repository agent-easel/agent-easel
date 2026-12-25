import { gunzipSync } from "node:zlib";
import { assert, expect, it } from "@effect/vitest";
import type { RunDetail } from "@agent-easel/contracts";
import { FACTORY_MINIMUM_SERVER_PROTOCOL, FACTORY_PROTOCOL } from "@agent-easel/domain-validation";
import { remotePrepared } from "./support/remote-clients.ts";

const NAVIGATION = "/api/run-navigation";

const declared = {
  "x-factory-protocol": String(FACTORY_PROTOCOL),
  "x-factory-protocol-minimum": String(FACTORY_MINIMUM_SERVER_PROTOCOL),
};

async function phoneWithRun(context: Parameters<typeof remotePrepared>[0]) {
  const { server, input } = await remotePrepared(context);
  const phone = await server.approvedPhone("iPhone 17", "ios");
  const started = await phone.send<RunDetail>("POST", "/api/runs", input);
  assert(started.body.ok);
  const read = (headers: Record<string, string> = {}, path = NAVIGATION) =>
    phone.asset(path, "GET", { ...declared, ...headers });
  return { server, phone, read, runId: started.body.value.id };
}

it("a phone that still holds the current Runs is told so without receiving them again", async (c) => {
  // Arrange
  const { read } = await phoneWithRun(c);
  const first = await read();

  // Act
  const again = await read({ "if-none-match": first.etag! });

  // Assert
  expect(first.status).toBe(200);
  expect(again.status).toBe(304);
  expect(again.data.byteLength).toBe(0);
  expect(again.etag).toBe(first.etag);
  expect(again.cacheControl).toBe("no-store");
});

it("a phone holding older Runs receives the changed ones under a new tag", async (c) => {
  // Arrange
  const { phone, read, runId } = await phoneWithRun(c);
  const first = await read();
  const renamed = await phone.send("PATCH", `/api/runs/${runId}`, { title: "Renamed Run" });
  assert(renamed.body.ok);

  // Act
  const changed = await read({ "if-none-match": first.etag! });

  // Assert
  expect(changed.status).toBe(200);
  expect(changed.etag).not.toBe(first.etag);
  expect(changed.data.toString()).toContain("Renamed Run");
});

it("a revoked phone is refused even with the tag of Runs it once read", async (c) => {
  // Arrange
  const { server, phone, read } = await phoneWithRun(c);
  const first = await read();
  await server.host("POST", `/api/host/clients/${phone.id}/revoke`);

  // Act
  const refused = await read({ "if-none-match": first.etag! });

  // Assert
  expect(refused.status).toBe(401);
});

it("a client that accepts gzip receives the same answer compressed", async (c) => {
  // Arrange
  const { read, runId } = await phoneWithRun(c);
  const plain = await read({}, `/api/runs/${runId}`);

  // Act
  const compressed = await read({ "accept-encoding": "gzip, deflate" }, `/api/runs/${runId}`);

  // Assert
  expect(compressed.data.byteLength).toBeLessThan(plain.data.byteLength);
  expect(gunzipSync(compressed.data).equals(plain.data)).toBe(true);
  expect(compressed.etag).toBe(plain.etag);
});
