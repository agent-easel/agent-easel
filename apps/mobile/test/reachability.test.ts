import assert from "node:assert/strict";
import { test } from "node:test";
import { runOperations } from "@agent-easel/contracts";
import { callPaired, watchPairedReachability } from "../src/access/paired-client.ts";
import { PairingScope } from "../src/access/pairing-scope.ts";
import { OperationFailure } from "../src/access/pinned-client.ts";
import { ServerReachability } from "../src/access/reachability.ts";
import { Host } from "./support/host.ts";
import { LAN, PINNED, pairApproved, settled } from "./support/pairing-harness.ts";

const listRuns = (host: Host) => callPaired(host, runOperations.listRunNavigation);

function watched(scope: PairingScope) {
  const reachability = new ServerReachability(scope);
  const unwatch = watchPairedReachability(reachability.track);
  return { reachability, unwatch };
}

await test("a paired request that cannot reach the computer marks the server unreachable", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { scope } = await pairApproved(host);
  const { reachability, unwatch } = watched(scope);
  host.listen(LAN, PINNED, false);

  // Act
  await assert.rejects(listRuns(host));
  unwatch();

  // Assert
  assert.equal(reachability.state, "unreachable");
});

await test("the next answered request makes the server reachable again", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { scope } = await pairApproved(host);
  const { reachability, unwatch } = watched(scope);
  host.listen(LAN, PINNED, false);
  await assert.rejects(listRuns(host));

  // Act
  host.listen(LAN, PINNED);
  await listRuns(host);
  unwatch();

  // Assert
  assert.equal(reachability.state, "reachable");
});

await test("a refusal is an answer: a revoked phone is not an unreachable server", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { scope } = await pairApproved(host);
  const { reachability, unwatch } = watched(scope);
  host.listen(LAN, PINNED, false);
  await assert.rejects(listRuns(host));
  host.listen(LAN, PINNED);

  // Act
  host.decide("revoked");
  await assert.rejects(listRuns(host), OperationFailure);
  unwatch();

  // Assert
  assert.equal(reachability.state, "reachable");
});

await test("a pairing change forgets that the previous pairing's server was unreachable", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { scope } = await pairApproved(host);
  const { reachability, unwatch } = watched(scope);
  host.listen(LAN, PINNED, false);
  await assert.rejects(listRuns(host));
  let heard = 0;
  reachability.subscribe(() => heard++);

  // Act
  scope.advance();
  unwatch();

  // Assert
  assert.equal(reachability.state, "reachable");
  assert.equal(heard, 1);
});

await test("an outcome from a request begun under a superseded pairing does not touch the new one", async () => {
  // Arrange
  const host: Host = new Host().listen(LAN, PINNED);
  const { scope } = await pairApproved(host);
  const { reachability, unwatch } = watched(scope);
  let release!: () => void;
  host.holdProduct = new Promise((resolve) => (release = resolve));
  const late = listRuns(host).catch((cause: unknown) => cause);
  await settled();
  scope.advance();
  host.listen(LAN, PINNED, false);

  // Act
  release();
  await late;
  unwatch();

  // Assert
  assert.equal(reachability.state, "reachable");
});
