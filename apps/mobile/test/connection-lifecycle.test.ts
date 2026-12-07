import assert from "node:assert/strict";
import { test } from "node:test";
import { runOperations } from "@agent-easel/contracts";
import { callPaired, watchPairedRejections } from "../src/access/paired-client.ts";
import { PairingScope } from "../src/access/pairing-scope.ts";
import { DISCONNECTED_MESSAGE, PairingSession } from "../src/access/pairing-session.ts";
import { OperationFailure } from "../src/access/pinned-client.ts";
import { AccessFailure } from "../src/access/server-access.ts";
import { Host } from "./support/host.ts";
import {
  LAN,
  PINNED,
  SECOND_TOKEN,
  TAILNET,
  TOKEN,
  link,
  settled,
  until,
} from "./support/pairing-harness.ts";

function session(host: Host) {
  const ticks: (() => void)[] = [];
  const scope = new PairingScope();
  const pairing = new PairingSession(host, {
    scope,
    wait: (_ms, signal) =>
      new Promise<void>((resolve) => {
        ticks.push(resolve);
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  });
  return {
    pairing,
    scope,
    async recheckOnce() {
      await settled();
      ticks.shift()?.();
      await settled();
    },
  };
}

async function pairApproved(
  host: Host,
  addresses: readonly string[] = [LAN],
  token = TOKEN,
  existing?: ReturnType<typeof session>,
) {
  host.issueCode(token);
  const paired = existing ?? session(host);
  paired.pairing.submit(link(addresses, token));
  await until(paired.pairing, "waiting");
  host.decide("approved");
  await paired.recheckOnce();
  await until(paired.pairing, "paired");
  return paired;
}

const listRuns = (host: Host) => callPaired(host, runOperations.listRunNavigation);

function watched(pairing: PairingSession) {
  return watchPairedRejections((record) => pairing.credentialRejected(record));
}

async function idle(pairing: PairingSession) {
  for (let attempt = 0; attempt < 50 && pairing.state.step === "paired"; attempt++) await settled();
  return pairing.state;
}

await test("the paired state carries what the Connection screen shows", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).listen(TAILNET, PINNED);

  // Act
  const { pairing } = await pairApproved(host, [LAN, TAILNET]);

  // Assert
  assert.deepEqual(pairing.state, {
    step: "paired",
    server: { name: "studio-mac.local", address: "192.168.1.20:4312" },
    label: "iPhone 17",
    origins: [LAN, TAILNET],
    pairedAt: "2026-12-06T14:10:00.000Z",
  });
});

await test("a restarted phone shows the same pairing details", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED).listen(TAILNET, PINNED);
  const { pairing } = await pairApproved(host, [LAN, TAILNET]);
  const restarted = new PairingSession(host, { wait: () => Promise.resolve() });

  // Act
  await restarted.restore();

  // Assert
  assert.deepEqual(restarted.state, pairing.state);
});

await test("Disconnect ends only this phone's credential, forgets it and returns to Connect", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  const before = host.received.length;

  // Act
  await pairing.disconnect();

  // Assert
  assert.deepEqual(pairing.state, { step: "idle" });
  assert.equal(host.storedCredential(), undefined);
  assert.deepEqual(host.received.slice(before), [
    { method: "POST", path: "/api/client-access/disconnect", credential: "credential-1" },
  ]);
  assert.equal([...host.clients.values()][0]?.status, "revoked");
});

await test("Disconnect while the computer is unreachable still forgets the credential and says so", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  host.listen(LAN, PINNED, false);

  // Act
  await pairing.disconnect();

  // Assert
  assert.equal(host.storedCredential(), undefined);
  assert.deepEqual(pairing.state, {
    step: "idle",
    message:
      "This phone is disconnected. Your computer could not confirm it, so remove it in Settings → Devices & access.",
  });
});

await test("a revocation seen by any paired request returns to Connect with the disconnected message", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  const unwatch = watched(pairing);

  // Act
  host.decide("revoked");
  await assert.rejects(listRuns(host), OperationFailure);
  const state = await idle(pairing);
  unwatch();

  // Assert
  assert.deepEqual(state, { step: "idle", message: DISCONNECTED_MESSAGE });
  assert.equal(host.storedCredential(), undefined);
});

await test("a refusal the server does not call a revocation keeps the phone paired", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  const unwatch = watched(pairing);
  host.refusing = true;

  // Act
  await assert.rejects(listRuns(host), OperationFailure);
  await settled();
  await settled();
  unwatch();

  // Assert
  assert.equal(pairing.state.step, "paired");
  assert.equal(host.storedCredential(), "credential-1");
});

await test("an unreachable computer is a network failure, never a revocation", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  const unwatch = watched(pairing);
  host.listen(LAN, PINNED, false);

  // Act
  await assert.rejects(
    listRuns(host),
    (cause) => cause instanceof AccessFailure && cause.kind === "unreachable",
  );
  await settled();
  unwatch();

  // Assert
  assert.equal(pairing.state.step, "paired");
  assert.equal(host.storedCredential(), "credential-1");
});

await test("losing the network between the refusal and the revocation check keeps the credential", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  const unwatch = watched(pairing);
  host.decide("revoked");
  host.onRefusal = () => host.listen(LAN, PINNED, false);

  // Act
  await assert.rejects(listRuns(host), OperationFailure);
  await settled();
  await settled();
  unwatch();

  // Assert
  assert.equal(pairing.state.step, "paired");
  assert.equal(host.storedCredential(), "credential-1");
});

await test("a late refusal from a superseded pairing does not disconnect the pairing that replaced it", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const first = await pairApproved(host);
  const unwatch = watched(first.pairing);
  let release!: () => void;
  host.holdProduct = new Promise((resolve) => (release = resolve));
  const late = listRuns(host).catch((cause: unknown) => cause);
  await settled();
  await first.pairing.disconnect();
  await pairApproved(host, [LAN], SECOND_TOKEN, first);
  assert.equal(host.storedCredential(), "credential-2");

  // Act
  release();
  const outcome = await late;
  await settled();
  await settled();
  unwatch();

  // Assert
  assert.ok(outcome instanceof OperationFailure);
  assert.equal(first.pairing.state.step, "paired");
  assert.equal(host.storedCredential(), "credential-2");
});

await test("a refusal reported after the phone already left is ignored", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  const unwatch = watched(pairing);
  let release!: () => void;
  host.holdProduct = new Promise((resolve) => (release = resolve));
  const late = listRuns(host).catch((cause: unknown) => cause);
  await settled();
  await pairing.disconnect();

  // Act
  release();
  await late;
  await settled();
  unwatch();

  // Assert
  assert.deepEqual(pairing.state, { step: "idle" });
});

await test("a revocation answer for a superseded pairing, arriving after the phone paired again, is ignored", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const first = await pairApproved(host);
  const unwatch = watched(first.pairing);
  let release!: () => void;
  host.holdScope = new Promise((resolve) => (release = resolve));
  host.decide("revoked");
  await assert.rejects(listRuns(host), OperationFailure);
  await settled();
  await first.pairing.disconnect();
  host.holdScope = undefined;
  await pairApproved(host, [LAN], SECOND_TOKEN, first);

  // Act
  release();
  await settled();
  await settled();
  unwatch();

  // Assert
  assert.equal(first.pairing.state.step, "paired");
  assert.equal(host.storedCredential(), "credential-2");
});

await test("the cache scope advances when a pairing starts and when it ends, however it ends", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing, scope } = await pairApproved(host);
  const pairedAt = scope.current;
  const unwatch = watched(pairing);

  // Act
  host.decide("revoked");
  await assert.rejects(listRuns(host), OperationFailure);
  await idle(pairing);
  unwatch();

  // Assert
  assert.ok(pairedAt > 0);
  assert.ok(scope.current > pairedAt);
});

await test("Disconnect advances the cache scope once", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing, scope } = await pairApproved(host);
  const pairedAt = scope.current;

  // Act
  await pairing.disconnect();

  // Assert
  assert.equal(scope.current, pairedAt + 1);
});

await test("a screen that makes no authenticated request can still ask whether the phone was revoked", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);

  // Act
  await pairing.verify();
  const kept = pairing.state.step;
  host.decide("revoked");
  await pairing.verify();

  // Assert
  assert.equal(kept, "paired");
  assert.deepEqual(pairing.state, { step: "idle", message: DISCONNECTED_MESSAGE });
  assert.equal(host.storedCredential(), undefined);
});

await test("asking while the computer is unreachable keeps the phone paired", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { pairing } = await pairApproved(host);
  host.decide("revoked");
  host.listen(LAN, PINNED, false);

  // Act
  await pairing.verify();

  // Assert
  assert.equal(pairing.state.step, "paired");
  assert.equal(host.storedCredential(), "credential-1");
});
