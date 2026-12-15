import assert from "node:assert/strict";
import { clientAccessServerOperations } from "@agent-easel/contracts";
import { test, vi } from "vite-plus/test";
import { callPaired } from "../src/access/paired-client.ts";
import { PairingSession } from "../src/access/pairing-session.ts";
import { Host } from "./support/host.ts";
import {
  LAN,
  OTHER,
  PINNED,
  TAILNET,
  TOKEN,
  link,
  settled,
  until,
} from "./support/pairing-harness.ts";

function session(host: Host) {
  const ticks: (() => void)[] = [];
  const pairing = new PairingSession(host, {
    wait: (_ms, signal) =>
      new Promise<void>((resolve) => {
        ticks.push(resolve);
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  return {
    pairing,
    async recheckOnce() {
      await settled();
      ticks.shift()?.();
      await settled();
    },
  };
}

const sentBody = (host: Host, index: number): unknown =>
  JSON.parse(host.received.at(index)?.body ?? "null");

test("a pairing payload redeems the code over the pinned address and waits for approval", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).listen(TAILNET, PINNED).issueCode(TOKEN);
  const { pairing } = session(host);

  // Act
  pairing.submit(link([LAN, TAILNET]));
  const state = await until(pairing, "waiting");

  // Assert
  assert.deepEqual(state, {
    step: "waiting",
    server: { name: "studio-mac.local", address: "192.168.1.20:4312" },
    label: "iPhone 17",
  });
  assert.deepEqual(
    host.received.map(({ method, path }) => `${method} ${path}`),
    ["GET /api/protocol", "POST /api/client-access/phone-pairing"],
  );
  assert.deepEqual(sentBody(host, 1), {
    token: TOKEN,
    label: "iPhone 17",
    platform: "ios",
  });
  assert.equal(host.storedCredential(), "credential-1");
});

test("approval on the computer keeps the stored credential and pairs the phone", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);
  pairing.submit(link([LAN]));
  await until(pairing, "waiting");
  await recheckOnce();

  // Act
  host.decide("approved");
  await recheckOnce();

  // Assert
  assert.deepEqual(pairing.state, {
    step: "paired",
    server: { name: "192.168.1.20", address: "192.168.1.20:4312" },
    label: "iPhone 17",
    origins: [LAN],
    pairedAt: "2026-12-06T14:10:00.000Z",
  });
  assert.equal(host.storedCredential(), "credential-1");
  assert.deepEqual(JSON.parse((await host.stored())!.record), {
    server: { name: "192.168.1.20", address: "192.168.1.20:4312" },
    label: "iPhone 17",
    status: "approved",
    clientId: "client-1",
    pairedAt: "2026-12-06T14:10:00.000Z",
  });
  assert.deepEqual(
    host.received.slice(2).map(({ path, credential }) => `${path} ${credential}`),
    ["/api/client-access credential-1", "/api/client-access credential-1"],
  );
});

test("a denied request forgets the credential and returns to Connect with a message", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);
  pairing.submit(link([LAN]));
  await until(pairing, "waiting");

  // Act
  host.decide("denied");
  await recheckOnce();

  // Assert
  assert.deepEqual(pairing.state, {
    step: "idle",
    message: "Your computer denied this phone. Ask the owner to pair it again.",
  });
  assert.equal(host.storedCredential(), undefined);
});

test("Cancel while waiting forgets the credential, and a later approval does not pair", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);
  pairing.submit(link([LAN]));
  await until(pairing, "waiting");

  // Act
  await pairing.cancel();
  host.decide("approved");
  await recheckOnce();

  // Assert
  assert.deepEqual(pairing.state, { step: "idle" });
  assert.equal(host.storedCredential(), undefined);
  assert.deepEqual(
    host.received.map(({ path }) => path),
    ["/api/protocol", "/api/client-access/phone-pairing"],
  );
});

test("Cancel before the redeem answers forgets the credential it captures", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  let release!: () => void;
  host.holdRedeem = new Promise((resolve) => (release = resolve));
  const { pairing } = session(host);
  pairing.submit(link([LAN]));
  await until(pairing, "checking");
  await settled();

  // Act
  await pairing.cancel();
  release();
  await settled();
  await settled();

  // Assert
  assert.deepEqual(pairing.state, { step: "idle" });
  assert.equal(host.storedCredential(), undefined);
});

test("a certificate authority other than the pinned one stops pairing before the code is sent", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, OTHER).issueCode(TOKEN);
  const { pairing } = session(host);

  // Act
  pairing.submit(link([LAN]));
  const state = await until(pairing, "failed");

  // Assert
  assert.deepEqual(state, {
    step: "failed",
    message:
      "The server's certificate does not match the pairing code. Nothing was sent. Check that you scanned the code on your own computer.",
    canRetry: false,
  });
  assert.deepEqual(host.received, []);
  assert.equal(host.storedCredential(), undefined);
});

test("an unreachable address falls back to the next one the host advertises", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED, false).listen(TAILNET, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);

  // Act
  pairing.submit(link([LAN, TAILNET]));
  const state = await until(pairing, "waiting");

  // Assert
  assert.deepEqual(state, {
    step: "waiting",
    server: { name: "studio-mac.local", address: "studio-mac.local:4312" },
    label: "iPhone 17",
  });
  assert.deepEqual((await host.stored())!.origins, [TAILNET, LAN]);
  host.decide("approved");
  await recheckOnce();
  const restored = session(host).pairing;
  await restored.restore();
  assert.equal(restored.state.step, "paired");
  assert.deepEqual(restored.state.origins, [TAILNET, LAN]);
});

test("a legacy pairing tries its recorded working origin first after restart", async () => {
  // Arrange
  const host = new Host().listen(LAN, PINNED).listen(TAILNET, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);
  pairing.submit(link([LAN, TAILNET]));
  await until(pairing, "waiting");
  host.decide("approved");
  await recheckOnce();
  const record = JSON.parse((await host.stored())!.record);
  record.server.address = "studio-mac.local:4312";
  await host.updateRecord(JSON.stringify(record));
  host.listen(LAN, PINNED, false);
  const send = vi.spyOn(host, "send");
  const restored = session(host).pairing;

  // Act
  await restored.restore();
  await callPaired(host, clientAccessServerOperations.getProtocol, { credential: "none" });
  await restored.verify();

  // Assert
  assert.equal(restored.state.step, "paired");
  assert.deepEqual(restored.state.origins, [TAILNET, LAN]);
  assert.deepEqual(
    send.mock.calls.map(([request]) => request.origin),
    [TAILNET, TAILNET],
  );
});

test("when no address answers, Try again repeats the pairing once the computer is reachable", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED, false).issueCode(TOKEN);
  const { pairing } = session(host);
  pairing.submit(link([LAN]));
  const failed = await until(pairing, "failed");
  host.listen(LAN, PINNED);

  // Act
  pairing.retry();
  const state = await until(pairing, "waiting");

  // Assert
  assert.deepEqual(failed, {
    step: "failed",
    message:
      "Can't reach AgentEasel at 192.168.1.20:4312. Check that this phone is on the same network as your computer.",
    canRetry: true,
  });
  assert.equal(state.step, "waiting");
});

test("a used or expired pairing code returns to Connect with the host's instruction", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = session(host);

  // Act
  pairing.submit(link([LAN]));
  const state = await until(pairing, "failed");

  // Assert
  assert.deepEqual(state, {
    step: "failed",
    message:
      "This pairing code expired or was already used. Choose New code on the AgentEasel host and scan again.",
    canRetry: false,
  });
  assert.equal(host.storedCredential(), undefined);
});

test("a server older than the phone requires is refused before the code is sent", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  host.protocol = { protocol: 28, minimumPeerProtocol: 27, application: "0.9.0" };
  const { pairing } = session(host);

  // Act
  pairing.submit(link([LAN]));
  const state = await until(pairing, "failed");

  // Assert
  assert.deepEqual(state, {
    step: "failed",
    message:
      "The server speaks AgentEasel protocol 28; this client requires at least 29. Update the AgentEasel server on its host.",
    canRetry: false,
  });
  assert.deepEqual(
    host.received.map(({ path }) => path),
    ["/api/protocol"],
  );
});

test("an entered address shows the presented fingerprint and sends nothing until confirmed", async () => {
  // Arrange
  const host: Host = new Host().listen(TAILNET, PINNED);
  const { pairing } = session(host);

  // Act
  pairing.submit(`${TAILNET}#sha256=${PINNED}`);
  const state = await until(pairing, "confirm");

  // Assert
  assert.deepEqual(state, {
    step: "confirm",
    server: { name: "studio-mac.local", address: "studio-mac.local:4312" },
    fingerprint: PINNED,
    expectedFingerprint: PINNED,
  });
  assert.deepEqual(host.received, []);
});

test("confirming the fingerprint requests access as a phone over the pinned address", async () => {
  // Arrange
  const host: Host = new Host().listen(TAILNET, PINNED);
  const { pairing } = session(host);
  pairing.submit(TAILNET);
  await until(pairing, "confirm");

  // Act
  pairing.confirm();
  const state = await until(pairing, "waiting");

  // Assert
  assert.deepEqual(state, {
    step: "waiting",
    server: { name: "studio-mac.local", address: "studio-mac.local:4312" },
    label: "iPhone 17",
  });
  assert.deepEqual(
    host.received.map(({ method, path }) => `${method} ${path}`),
    ["GET /api/protocol", "POST /api/client-access/requests"],
  );
  assert.deepEqual(sentBody(host, 1), {
    label: "iPhone 17",
    kind: "phone",
    platform: "ios",
  });
  assert.deepEqual(await host.stored(), {
    origins: [TAILNET],
    fingerprint: PINNED,
    record: JSON.stringify({
      server: { name: "studio-mac.local", address: "studio-mac.local:4312" },
      label: "iPhone 17",
      status: "pending",
    }),
  });
});

test("a typed address or link that cannot be a server is refused without a request", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = session(host);

  // Act
  pairing.submit("http://192.168.1.20:4312");

  // Assert
  assert.deepEqual(pairing.state, {
    step: "failed",
    message:
      "Enter the server's https:// address, for example https://factory.tail.example:4312, or paste the pairing link.",
    canRetry: false,
  });
  assert.deepEqual(host.received, []);
});

test("an unreachable recheck keeps waiting for approval", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);
  pairing.submit(link([LAN]));
  await until(pairing, "waiting");
  host.listen(LAN, PINNED, false);
  await recheckOnce();

  // Act
  host.listen(LAN, PINNED);
  host.decide("approved");
  await recheckOnce();

  // Assert
  assert.equal(pairing.state.step, "paired");
});

test("a phone restarted while waiting resumes waiting, and an approved phone opens paired", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  const first = session(host);
  first.pairing.submit(link([LAN]));
  await until(first.pairing, "waiting");
  const restarted = session(host);

  // Act
  await restarted.pairing.restore();
  const waiting = restarted.pairing.state;
  host.decide("approved");
  await restarted.recheckOnce();
  const reopened = session(host);
  await reopened.pairing.restore();

  // Assert
  assert.equal(waiting.step, "waiting");
  assert.equal(restarted.pairing.state.step, "paired");
  assert.deepEqual(reopened.pairing.state, {
    step: "paired",
    server: { name: "192.168.1.20", address: "192.168.1.20:4312" },
    label: "iPhone 17",
    origins: [LAN],
    pairedAt: "2026-12-06T14:10:00.000Z",
  });
});

test("a request revoked or forgotten on the computer returns to Connect", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).issueCode(TOKEN);
  const { pairing, recheckOnce } = session(host);
  pairing.submit(link([LAN]));
  await until(pairing, "waiting");

  // Act
  host.clients.clear();
  await recheckOnce();

  // Assert
  assert.deepEqual(pairing.state, {
    step: "idle",
    message: "Your computer no longer has this request. Pair the phone again.",
  });
  assert.equal(host.storedCredential(), undefined);
});
