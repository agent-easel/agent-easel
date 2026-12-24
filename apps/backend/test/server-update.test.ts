import { assert, expect, it } from "@effect/vitest";
import type { ServerUpdate } from "@agent-easel/contracts";
import { recordingUpdates, remoteServer } from "./support/remote-clients.ts";

it("an approved client's install request reaches the server's updater", async (c) => {
  // Arrange
  const { actions, updates } = recordingUpdates();
  const server = await remoteServer(c, { applicationUpdates: updates });
  const laptop = await server.approved("Laptop");

  // Act
  const reply = await laptop.send<ServerUpdate>("POST", "/api/server-update/install");

  // Assert
  assert(reply.body.ok);
  expect(reply.body.value.update.state).toBe("downloaded");
  expect(actions).toStrictEqual(["install"]);
});

it("a client awaiting approval cannot restart the server into an update", async (c) => {
  // Arrange
  const { actions, updates } = recordingUpdates();
  const server = await remoteServer(c, { applicationUpdates: updates });
  const pending = server.client();
  await pending.requestAccess("Unknown laptop");

  // Act
  const reply = await pending.send("POST", "/api/server-update/install");

  // Assert
  expect(reply.status).toBe(401);
  expect(actions).toStrictEqual([]);
});

it("an approved client moves the server to another release channel", async (c) => {
  // Arrange
  const server = await remoteServer(c, { applicationUpdates: recordingUpdates().updates });
  const laptop = await server.approved("Laptop");

  // Act
  const reply = await laptop.send<ServerUpdate>("PUT", "/api/server-update/channel", {
    channel: "stable",
  });

  // Assert
  assert(reply.body.ok, JSON.stringify(reply.body));
  expect(reply.body.value.channel).toBe("stable");
});

it("an unknown release channel is refused and the server keeps its own", async (c) => {
  // Arrange
  const { updates } = recordingUpdates();
  const server = await remoteServer(c, { applicationUpdates: updates });
  const laptop = await server.approved("Laptop");

  // Act
  const reply = await laptop.send("PUT", "/api/server-update/channel", { channel: "nightly" });

  // Assert
  expect(reply.status).toBe(400);
  expect(updates.status().channel).toBe("beta");
});

it("a server running from source has no release channel to change", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const laptop = await server.approved("Laptop");

  // Act
  const reply = await laptop.send("PUT", "/api/server-update/channel", { channel: "stable" });

  // Assert
  expect(reply).toMatchObject({ status: 409, body: { ok: false, error: { code: "conflict" } } });
});
