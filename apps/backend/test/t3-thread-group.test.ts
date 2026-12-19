import { assert, expect, it } from "@effect/vitest";
import { authorizedLiveOAuth, reportReadSchema } from "./support/boundaries-setup.ts";

type LiveOAuth = Awaited<ReturnType<typeof authorizedLiveOAuth>>;

async function openFence({ live, endpoint }: LiveOAuth) {
  const { authorizationIdentity } = await live.contract.inspect({ endpoint });
  assert(authorizationIdentity);
  return {
    endpoint,
    authorizationIdentity,
    signal: new AbortController().signal,
    refuseDispatch: async () => {},
    authorizeDispatch: async () => true,
  };
}

const string = { type: "string" };
const groupSchema = {
  type: "object",
  required: ["action"],
  properties: {
    threadId: string,
    environmentId: string,
    action: { type: "string", enum: ["group", "ungroup"] },
    group: {
      type: "object",
      required: ["id", "name"],
      properties: { id: string, name: string, icon: { type: "object" } },
    },
  },
};

it("refreshes native grouping independently of readiness and reporting", async (c) => {
  // Arrange
  let schema: Record<string, unknown> | undefined;
  const { live, endpoint } = await authorizedLiveOAuth(c, {
    readSchema: reportReadSchema,
    groupSchema: () => schema,
  });
  const inspect = () => live.contract.inspect({ endpoint });
  // Act
  const missing = await inspect();
  schema = groupSchema;
  const enabled = await inspect();
  schema = {
    ...groupSchema,
    properties: {
      ...groupSchema.properties,
      group: { ...groupSchema.properties.group, required: ["name", "id", "icon"] },
    },
  };
  const incompatible = await inspect();
  schema = undefined;
  const disabled = await inspect();
  // Assert
  const inspections = [missing, enabled, incompatible, disabled];
  expect(inspections.map((x) => x.support.threadGroups)).toEqual([false, true, false, false]);
  expect(inspections.every((x) => x.state === "ready" && x.support.reportReads)).toBe(true);
});

const group = { id: "3aef512b-46ae-4a5b-b155-06b0b38bc1ce", name: "EASEL-193 · Probe" };
const membership = (threadId: unknown) =>
  threadId === "member"
    ? { group: { ...group, icon: { kind: "lucide", name: "rocket", color: "blue" } } }
    : {};
it("reads explicit membership and leaves existing styling to T3 Code on rename", async (c) => {
  // Arrange
  const calls: unknown[] = [];
  const wire = await authorizedLiveOAuth(c, {
    runtimeActivity: ({ threadId }) => ({
      thread: {
        threadId,
        ...membership(threadId),
      },
    }),
    group: (args) => {
      calls.push(args);
      return { content: [], structuredContent: { sequence: 9 } };
    },
  });
  const { live, endpoint } = wire;
  const renamed = { ...group, name: "EASEL-193 · New" };
  // Act
  const loose = await live.threads.readGroup({ endpoint }, "loose");
  const member = await live.threads.readGroup({ endpoint }, "member");
  await live.threads.setGroup(await openFence(wire), "member", renamed);
  // Assert
  expect(loose).toBeNull();
  expect(member).toEqual(group);
  expect(calls).toEqual([{ threadId: "member", action: "group", group: renamed }]);
});

it("rejects mismatched membership, malformed groups and unconfirmed writes", async (c) => {
  // Arrange
  const replies = new Map<unknown, unknown>([
    ["denied", { content: [], isError: true }],
    ["member", { content: [], structuredContent: { sequence: "9" } }],
  ]);
  const wire = await authorizedLiveOAuth(c, {
    runtimeActivity: () => ({ thread: { threadId: "member", group: { id: "bad" } } }),
    group: ({ threadId }) => replies.get(threadId),
  });
  const { live, endpoint } = wire;
  const fence = await openFence(wire);
  // Act
  const read = (id: string) => live.threads.readGroup({ endpoint }, id);
  const write = (id: string) => live.threads.setGroup(fence, id, group);
  // Assert
  await expect(read("other")).rejects.toMatchObject({ kind: "invalid-response" });
  await expect(read("member")).rejects.toMatchObject({ kind: "invalid-response" });
  await expect(write("denied")).rejects.toMatchObject({ kind: "refused" });
  await expect(write("member")).rejects.toMatchObject({ kind: "invalid-response" });
});

it("bounds a stalled grouping write without replaying it", async (c) => {
  // Arrange
  let calls = 0;
  const wire = await authorizedLiveOAuth(c, {
    group: () => {
      calls++;
      return new Promise(() => {});
    },
  });
  // Act
  const pending = wire.live.threads.setGroup(await openFence(wire), "member", group);
  // Assert
  await expect(pending).rejects.toMatchObject({
    kind: "unavailable",
  });
  expect(calls).toBe(1);
});

it.for([
  {
    reason: "expired grant",
    identity: () => "previous",
    authorized: true,
    kind: "authorization-required",
  },
  { reason: "refused dispatch", identity: (id: string) => id, authorized: false, kind: "refused" },
])("a group write with a $reason cannot reach the T3 Code wire", async (row, c) => {
  // Arrange
  const wire = await authorizedLiveOAuth(c, {
    group: () => ({ content: [], structuredContent: { sequence: 9 } }),
  });
  const fence = await openFence(wire);
  // Act
  const written = wire.live.threads.setGroup(
    {
      ...fence,
      authorizationIdentity: row.identity(fence.authorizationIdentity),
      authorizeDispatch: async () => row.authorized,
    },
    "member",
    group,
  );
  // Assert
  await expect(written).rejects.toMatchObject({ kind: row.kind });
  expect(
    wire.external.sessionRequests.filter((request) => request.tool === "t3_thread_group"),
  ).toStrictEqual([]);
});

it("a group write resent on a replacement MCP session asks its dispatch fence again", async (c) => {
  // Arrange
  const wire = await authorizedLiveOAuth(c, {
    group: () => ({ content: [], structuredContent: { sequence: 9 } }),
  });
  const fence = await openFence(wire);
  wire.external.dropSessions();
  let asked = 0;
  let refused = 0;
  // Act
  const written = wire.live.threads.setGroup(
    {
      ...fence,
      authorizeDispatch: async () => ++asked === 1,
      refuseDispatch: async () => {
        refused++;
      },
    },
    "member",
    group,
  );
  // Assert
  await expect(written).rejects.toMatchObject({ kind: "refused" });
  expect([asked, refused]).toStrictEqual([2, 1]);
  expect(
    wire.external.sessionRequests.filter((request) => request.tool === "t3_thread_group"),
  ).toStrictEqual([]);
});
