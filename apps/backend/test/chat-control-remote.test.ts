import { assert, expect, it } from "@effect/vitest";
import type { ChatModelSettings, DiscordSettings } from "@agent-easel/contracts";
import { remoteServer } from "./support/remote-clients.ts";
import { controlledDiscord, PARTICIPANT_ID } from "./support/controlled-discord.ts";
import {
  chatModelSave,
  discordBot,
  discordConnectionSave,
  savedChatModel,
  savedDiscordConnection,
} from "./support/chat-control.ts";

const modelKey = "sk-controlled-model-key";

it("an approved client saves the host's Language model, and no reply carries its key", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const laptop = await server.approved("Laptop");

  // Act
  const saved = await laptop.send<ChatModelSettings>(
    "PUT",
    "/api/chat-control/model",
    chatModelSave({ key: { kind: "replace", value: modelKey } }),
  );

  // Assert
  assert(saved.body.ok, JSON.stringify(saved.body));
  const read = await laptop.send<ChatModelSettings>("GET", "/api/chat-control/model");
  assert(read.body.ok);
  expect(await server.factory.getChatModelSettings()).toStrictEqual(read.body);
  expect(read.body.value.configuration.model).toBe("model-a");
  expect(JSON.stringify([saved.body, read.body])).not.toContain(modelKey);
});

it("an approved client connects the host's Discord bot, and no reply carries its token", async (c) => {
  // Arrange
  const discord = await controlledDiscord(c);
  discord.addBot(discordBot);
  const server = await remoteServer(c, { discordApiUrl: discord.apiUrl });
  const laptop = await server.approved("Laptop");
  const saved = await laptop.send<DiscordSettings>(
    "PUT",
    "/api/chat-control/discord/connection",
    discordConnectionSave(),
  );
  assert(saved.body.ok, JSON.stringify(saved.body));

  // Act
  const checked = await laptop.send<DiscordSettings>("POST", "/api/chat-control/discord/check", {
    revision: saved.body.value.configuration.revision,
  });

  // Assert
  assert(checked.body.ok, JSON.stringify(checked.body));
  expect(discord.requests.length).toBeGreaterThan(0);
  const read = await laptop.send("GET", "/api/chat-control/discord");
  expect(await server.factory.getDiscordSettings()).toStrictEqual(read.body);
  expect(JSON.stringify([saved.body, checked.body, read.body])).not.toContain(discordBot.token);
});

it("an approved client changes the host's Chat control Access", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const laptop = await server.approved("Laptop");

  // Act
  const reply = await laptop.send<DiscordSettings>("PUT", "/api/chat-control/discord/access", {
    revision: 0,
    users: [PARTICIPANT_ID],
    bots: [],
    channels: [],
  });

  // Assert
  assert(reply.body.ok, JSON.stringify(reply.body));
  const read = await server.factory.getDiscordSettings();
  assert(read.ok);
  expect(read.value.access.users).toStrictEqual([PARTICIPANT_ID]);
});

it("a client still waiting for approval reads and changes no Chat control settings", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  await savedChatModel(server.factory, { baseUrl: "https://private-gateway.example/v1" });
  await savedDiscordConnection(server.factory);
  const model = await server.factory.getChatModelSettings();
  const waiting = server.client();
  await waiting.requestAccess("Unapproved laptop");

  // Act
  const replies = [
    await waiting.send("GET", "/api/chat-control/model"),
    await waiting.send("PUT", "/api/chat-control/model", chatModelSave({ revision: 1 })),
    await waiting.send("GET", "/api/chat-control/discord"),
    await waiting.send("PUT", "/api/chat-control/enabled", { enabled: true }),
  ];

  // Assert
  expect(replies.map((reply) => reply.status)).toStrictEqual([401, 401, 401, 401]);
  expect(JSON.stringify(replies.map((reply) => reply.body))).not.toContain("private-gateway");
  expect(await server.factory.getChatModelSettings()).toStrictEqual(model);
});
