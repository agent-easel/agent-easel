import { assert, expect, it } from "@effect/vitest";
import type {
  FactoryClient,
  JoinDetail,
  RunAttention,
  RunDetail,
  RunNavigationEntry,
  SubflowInvocationPage,
} from "@agent-easel/contracts";
import { FACTORY_PROTOCOL } from "@agent-easel/domain-validation";
import { remotePrepared, remoteServer } from "./support/remote-clients.ts";
import { nestedJoinCardFlow } from "./support/status-cards.ts";

it("a phone asking for access waits for the host owner as a phone with its platform", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const phone = server.phone("ios");

  // Act
  const requested = await phone.requestAccess("iPhone 17");

  // Assert
  const listed = await server.host<readonly FactoryClient[]>("GET", "/api/host/clients");
  assert(listed.body.ok);
  expect(listed.body.value).toMatchObject([
    { id: requested.id, label: "iPhone 17", kind: "phone", platform: "ios", status: "pending" },
  ]);
});

it.for([
  [{ label: "iPhone 17", kind: "phone" }, "A phone's platform must be ios or android."],
  [
    { label: "Pixel 10", kind: "phone", platform: "windows" },
    "A phone's platform must be ios or android.",
  ],
  [{ label: "Laptop", kind: "desktop", platform: "ios" }, "Only a phone names a platform."],
] as const)(
  "an access request %j is refused and nothing waits for the host owner",
  async ([request, message], c) => {
    // Arrange
    const server = await remoteServer(c);
    const device = server.client();

    // Act
    const reply = await device.send("POST", "/api/client-access/requests", request);

    // Assert
    expect(reply.status).toBe(400);
    expect(reply.body).toMatchObject({
      ok: false,
      error: { code: "validation", issues: [{ path: "platform", message }] },
    });
    expect(await server.host("GET", "/api/host/clients")).toMatchObject({
      body: { ok: true, value: [] },
    });
  },
);

it("an approved phone reads what its screens show over the secure listener", async (c) => {
  // Arrange
  const { server, input } = await remotePrepared(c, nestedJoinCardFlow);
  const phone = await server.approvedPhone("iPhone 17", "ios");
  const started = await phone.send<RunDetail>("POST", "/api/runs", input);
  assert(started.body.ok);
  const runId = started.body.value.id;
  const join = started.body.value.joins[0]!.blockId;

  // Act
  const navigation = await phone.send<readonly RunNavigationEntry[]>("GET", "/api/run-navigation");
  const detail = await phone.send<RunDetail>("GET", `/api/runs/${runId}`);
  const attention = await phone.send<readonly RunAttention[]>("GET", "/api/attention");
  const joinDetail = await phone.send<JoinDetail>("GET", `/api/runs/${runId}/joins/${join}`);
  const invocations = await phone.send<SubflowInvocationPage>(
    "GET",
    `/api/runs/${runId}/subflows/inner-0/invocations`,
  );

  // Assert
  assert(navigation.body.ok && detail.body.ok && attention.body.ok);
  assert(joinDetail.body.ok && invocations.body.ok);
  expect(navigation.body.value.map((entry) => entry.id)).toStrictEqual([runId]);
  expect(detail.body.value).toMatchObject({ id: runId, title: input.title });
  expect(attention.body.value).toStrictEqual([]);
  expect(joinDetail.body.value).toMatchObject({ round: 1, sources: expect.any(Array) });
  expect(invocations.body.value.invocations).toHaveLength(1);
});

it("a revoked phone is refused every read", async (c) => {
  // Arrange
  const { server, input } = await remotePrepared(c);
  const phone = await server.approvedPhone("Pixel 10", "android");
  const started = await phone.send<RunDetail>("POST", "/api/runs", input);
  assert(started.body.ok);
  const reads = ["/api/run-navigation", "/api/attention", `/api/runs/${started.body.value.id}`];

  // Act
  const revoked = await server.host<FactoryClient>("POST", `/api/host/clients/${phone.id}/revoke`);

  // Assert
  expect(revoked.body).toMatchObject({
    ok: true,
    value: { kind: "phone", platform: "android", status: "revoked" },
  });
  const refused = {
    status: 401,
    body: { ok: false, error: { code: "unauthorized", message: expect.stringMatching(/revoked/) } },
  };
  expect(await Promise.all(reads.map((path) => phone.send("GET", path)))).toMatchObject([
    refused,
    refused,
    refused,
  ]);
});

it("a phone that disconnects itself loses only its own access", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const leaving = await server.approvedPhone("iPhone 17", "ios");
  const staying = await server.approvedPhone("Pixel 10", "android");

  // Act
  const disconnected = await leaving.send<FactoryClient>("POST", "/api/client-access/disconnect");

  // Assert
  expect(disconnected).toMatchObject({
    status: 200,
    body: { ok: true, value: { id: leaving.id, kind: "phone", status: "revoked" } },
  });
  expect(await leaving.send("GET", "/api/run-navigation")).toMatchObject({
    status: 401,
    body: { ok: false, error: { code: "unauthorized", message: expect.stringMatching(/revoked/) } },
  });
  expect(await leaving.send("GET", "/api/client-access")).toMatchObject({
    body: { ok: true, value: { scope: "remote", access: { status: "revoked" } } },
  });
  expect(await staying.send("GET", "/api/run-navigation")).toMatchObject({
    status: 200,
    body: { ok: true, value: [] },
  });
  const listed = await server.host<readonly FactoryClient[]>("GET", "/api/host/clients");
  assert(listed.body.ok);
  expect(Object.fromEntries(listed.body.value.map(({ id, status }) => [id, status]))).toStrictEqual(
    {
      [leaving.id]: "revoked",
      [staying.id]: "approved",
    },
  );
});

it("disconnecting needs the caller's own approved credential", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const waiting = server.phone("ios");
  await waiting.requestAccess("iPhone 17");
  const anonymous = server.phone("android");
  const approved = await server.approvedPhone("Pixel 10", "android");

  // Act
  const replies = await Promise.all([
    waiting.send("POST", "/api/client-access/disconnect"),
    anonymous.send("POST", "/api/client-access/disconnect"),
    server.host("POST", "/api/client-access/disconnect"),
  ]);

  // Assert
  expect(replies.map(({ status }) => status)).toStrictEqual([401, 401, 404]);
  expect(await approved.send("GET", "/api/run-navigation")).toMatchObject({ status: 200 });
  const listed = await server.host<readonly FactoryClient[]>("GET", "/api/host/clients");
  assert(listed.body.ok);
  expect(listed.body.value.find(({ id }) => id === waiting.id)?.status).toBe("pending");
});

it("a phone at protocol 29 disconnects itself while a protocol 28 desktop is still served", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const phone = await server.approvedPhone("iPhone 17", "ios");
  const desktop = await server.approved("Laptop", "desktop", { protocol: 28, minimum: 28 });

  // Act
  const disconnected = await phone.send<FactoryClient>("POST", "/api/client-access/disconnect");

  // Assert
  expect(FACTORY_PROTOCOL).toBe(29);
  expect(disconnected).toMatchObject({ status: 200, body: { ok: true } });
  expect(await desktop.send("GET", "/api/flows")).toMatchObject({
    status: 200,
    body: { ok: true },
  });
});
