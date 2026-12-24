import { assert, expect, it } from "@effect/vitest";
import type { FactoryClient, PhonePairing } from "@agent-easel/contracts";
import { parsePhonePairingLink } from "@agent-easel/domain-validation";
import { phonePairingCodes } from "../src/phone-pairing.ts";
import { pairingPhone, remoteServer } from "./support/remote-clients.ts";
import { shiftedClock } from "./support/seed-clock.ts";

it("a phone redeems the host's pairing code over the pinned listener and waits for approval as a phone", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const issued = await server.host<PhonePairing>("POST", "/api/host/phone-pairing");
  assert(issued.body.ok);
  const phone = await pairingPhone(c, issued.body.value.payload, "ios");

  // Act
  const redeemed = await phone.redeemPairing("iPhone 17");

  // Assert
  expect(redeemed.status).toBe(201);
  assert(redeemed.body.ok);
  expect(redeemed.body.value.credential).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
  const listed = await server.host<readonly FactoryClient[]>("GET", "/api/host/clients");
  assert(listed.body.ok);
  expect(listed.body.value).toStrictEqual([redeemed.body.value.client]);
  expect(redeemed.body.value.client).toMatchObject({
    label: "iPhone 17",
    kind: "phone",
    platform: "ios",
    status: "pending",
    verificationCode: expect.stringMatching(/^\d{3} \d{3}$/),
  });
});

it("the pairing link names the listener's addresses, its pinned authority and a short-lived code", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const remote = await server.host<{ addresses: string[]; certificateFingerprint: string }>(
    "GET",
    "/api/host/remote-access",
  );
  assert(remote.body.ok);
  const before = Date.now();

  // Act
  const issued = await server.host<PhonePairing>("POST", "/api/host/phone-pairing");

  // Assert
  expect(issued.headers["cache-control"]).toBe("no-store");
  assert(issued.body.ok);
  const { payload, expiresAt } = issued.body.value;
  expect(payload).toMatch(/^agenteasel:\/\/pair\?/);
  expect(parsePhonePairingLink(payload)).toStrictEqual({
    addresses: remote.body.value.addresses,
    fingerprint: remote.body.value.certificateFingerprint,
    token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
  });
  const lifetime = Date.parse(expiresAt) - before;
  expect(lifetime).toBeGreaterThan(4.5 * 60_000);
  expect(lifetime).toBeLessThanOrEqual(5 * 60_000 + 1000);
});

const refusedCode = {
  status: 401,
  body: {
    ok: false,
    error: { code: "unauthorized", message: expect.stringMatching(/expired or was already used/) },
  },
};

async function issuedPairing(server: Awaited<ReturnType<typeof remoteServer>>) {
  const issued = await server.host<PhonePairing>("POST", "/api/host/phone-pairing");
  assert(issued.body.ok);
  return issued.body.value.payload;
}

async function waitingLabels(server: Awaited<ReturnType<typeof remoteServer>>) {
  const listed = await server.host<readonly FactoryClient[]>("GET", "/api/host/clients");
  assert(listed.body.ok);
  return listed.body.value.map((client) => client.label);
}

it("a pairing code works once: a second phone presenting it is refused", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const payload = await issuedPairing(server);
  const first = await pairingPhone(c, payload, "ios");
  const second = await pairingPhone(c, payload, "android");
  assert((await first.redeemPairing("iPhone 17")).body.ok);

  // Act
  const reused = await second.redeemPairing("Pixel 10");

  // Assert
  expect(reused).toMatchObject(refusedCode);
  expect(await waitingLabels(server)).toStrictEqual(["iPhone 17"]);
});

it("phones presenting one pairing code at the same time create exactly one request", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const payload = await issuedPairing(server);
  const phones = await Promise.all(
    ["One", "Two", "Three"].map(() => pairingPhone(c, payload, "android")),
  );

  // Act
  const replies = await Promise.all(phones.map((phone, index) => phone.redeemPairing(`P${index}`)));

  // Assert
  expect(replies.map((reply) => reply.status).toSorted((a, b) => a - b)).toStrictEqual([
    201, 401, 401,
  ]);
  expect(await waitingLabels(server)).toHaveLength(1);
});

it("a pairing code expires five minutes after the host issued it", async (c) => {
  // Arrange
  let offset = 0;
  const server = await remoteServer(c, { clock: shiftedClock(() => offset) });
  const phone = await pairingPhone(c, await issuedPairing(server), "ios");
  offset = 5 * 60_000;

  // Act
  const late = await phone.redeemPairing("iPhone 17");

  // Assert
  expect(late).toMatchObject(refusedCode);
  expect(await waitingLabels(server)).toStrictEqual([]);
});

it("choosing New code invalidates the code shown before it", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const previous = await pairingPhone(c, await issuedPairing(server), "ios");
  const current = await pairingPhone(c, await issuedPairing(server), "ios");

  // Act
  const stale = await previous.redeemPairing("Old scan");
  const fresh = await current.redeemPairing("New scan");

  // Assert
  expect(stale).toMatchObject(refusedCode);
  expect(fresh.status).toBe(201);
  expect(await waitingLabels(server)).toStrictEqual(["New scan"]);
});

it("a phone pairs with the code an approved client issued", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const laptop = await server.approved("Laptop");
  const issued = await laptop.send<PhonePairing>("POST", "/api/host/phone-pairing");
  assert(issued.body.ok, JSON.stringify(issued.body));
  const phone = await pairingPhone(c, issued.body.value.payload, "ios");

  // Act
  const redeemed = await phone.redeemPairing("iPhone 17");

  // Assert
  expect(redeemed).toMatchObject({
    status: 201,
    body: { ok: true, value: { client: { label: "iPhone 17", status: "pending" } } },
  });
});

it("a client still waiting for approval cannot issue a pairing code", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const waiting = server.client();
  await waiting.requestAccess("Unapproved laptop");

  // Act
  const reply = await waiting.send("POST", "/api/host/phone-pairing");

  // Assert
  expect(reply).toMatchObject({ status: 401, body: { ok: false } });
});

it("the host cannot issue a pairing code while remote access is off", async (c) => {
  // Arrange
  const server = await remoteServer(c, { remoteDisabled: true });

  // Act
  const reply = await server.host("POST", "/api/host/phone-pairing");

  // Assert
  expect(reply).toMatchObject({
    status: 409,
    body: {
      ok: false,
      error: { code: "conflict", message: expect.stringMatching(/remote access/) },
    },
  });
});

it("a pairing code refused because too many devices wait still works once the owner answers them", async (c) => {
  // Arrange
  const server = await remoteServer(c);
  const waiting = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      server.factory.requestClientAccess({ label: `Kiosk ${index}`, kind: "browser" }),
    ),
  );
  const phone = await pairingPhone(c, await issuedPairing(server), "android");
  const refused = await phone.redeemPairing("Pixel 10");
  expect(refused).toMatchObject({ status: 409, body: { error: { code: "conflict" } } });
  const first = waiting[0]!;
  assert(first.ok);
  assert((await server.factory.denyClient(first.value.client.id)).ok);

  // Act
  const redeemed = await phone.redeemPairing("Pixel 10");

  // Assert
  expect(redeemed.status).toBe(201);
});

it("restore() does not resurrect a pairing code superseded by a later issue() even after the newer code is consumed", () => {
  // Arrange
  const codes = phonePairingCodes(() => 1_000);
  const first = codes.issue();
  const firstConsumed = codes.consume(first.token);
  assert(firstConsumed);
  const second = codes.issue();
  const secondConsumed = codes.consume(second.token);
  assert(secondConsumed);

  // Act
  firstConsumed.restore();

  // Assert
  expect(codes.consume(first.token)).toBeUndefined();
});

it("restore() is one-shot and does not resurrect a code after it is restored and consumed again", () => {
  // Arrange
  const codes = phonePairingCodes(() => 1_000);
  const issued = codes.issue();
  const firstConsumed = codes.consume(issued.token);
  assert(firstConsumed);
  firstConsumed.restore();
  const secondConsumed = codes.consume(issued.token);
  assert(secondConsumed);

  // Act
  firstConsumed.restore();

  // Assert
  expect(codes.consume(issued.token)).toBeUndefined();
});
