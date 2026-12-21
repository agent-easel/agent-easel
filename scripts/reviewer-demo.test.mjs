import { X509Certificate } from "node:crypto";
import { stat, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { request } from "node:https";
import test from "node:test";
import {
  FACTORY_PROTOCOL,
  parsePhonePairingLink,
} from "../packages/domain-validation/src/index.ts";
import { startReviewerDemo } from "./dev/reviewer-demo.ts";

function phone(demo, credential) {
  const pairing = parsePhonePairingLink(demo.link);
  assert.ok(pairing);
  assert.ok(pairing.fingerprint === new X509Certificate(demo.anchor).fingerprint256);
  return (path, method = "GET", data, beforeBody) =>
    new Promise((resolve, reject) => {
      const req = request(
        new URL(path, pairing.addresses[0]),
        {
          method,
          ca: demo.anchor,
          agent: false,
          headers: {
            ...(beforeBody ? { expect: "100-continue" } : {}),
            "x-factory-protocol": String(FACTORY_PROTOCOL),
            "x-factory-protocol-minimum": "29",
            "x-factory-request": "1",
            "content-type": "application/json",
            ...(credential ? { authorization: `Bearer ${credential}` } : {}),
          },
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode, value: JSON.parse(body).value }));
        },
      );
      req.on("error", reject);
      const send = () => req.end(JSON.stringify(data));
      if (beforeBody) {
        req.once("continue", () => beforeBody().then(send, (error) => req.destroy(error)));
        req.flushHeaders();
      } else send();
    });
}

async function redeem(demo, beforeBody) {
  return phone(demo)(
    "/api/client-access/phone-pairing",
    "POST",
    {
      token: parsePhonePairingLink(demo.link).token,
      platform: "ios",
      label: "Review phone",
    },
    beforeBody,
  );
}

await test("renewal refuses an in-flight scan and leaves exactly one approvable phone", async (t) => {
  // Arrange
  const demo = await startReviewerDemo("127.0.0.1");
  t.after(() => demo.close());
  const invitation = demo.link;

  // Act
  const grant = await redeem(demo, () => assert.rejects(demo.renew(), /pairing/i));

  // Assert
  assert.equal(grant.status, 201);
  assert.ok(demo.link === invitation);
  await assert.rejects(demo.renew(), /pairing/i);
  assert.equal((await redeem(demo)).status, 401);
  await demo.approve();
  await assert.rejects(demo.renew(), /pairing/i);
  assert.equal((await phone(demo, grant.value.credential)("/api/run-navigation")).status, 200);
});

await test("renewing a live invitation excludes another renewal and invalidates the first scan", async (t) => {
  // Arrange
  const demo = await startReviewerDemo("127.0.0.1");
  t.after(() => demo.close());
  const old = { link: demo.link, anchor: demo.anchor };

  // Act
  const renewal = demo.renew();
  const scan = redeem(old);
  await assert.rejects(demo.renew(), /pairing/i);
  await renewal;

  // Assert
  assert.ok([401, 403].includes((await scan).status));
  assert.equal((await redeem(old)).status, 401);
  assert.equal((await redeem(demo)).status, 201);
  await demo.approve();
});

await test("the gateway limits an approved phone to the sample Run and disconnect", async (t) => {
  // Arrange
  const demo = await startReviewerDemo("127.0.0.1");
  t.after(() => demo.close());
  // Act
  const protocol = await phone(demo)("/api/protocol");
  // Assert
  assert.equal(protocol.status, 200);
  const grant = await redeem(demo);
  assert.equal(grant.status, 201);
  const call = phone(demo, grant.value.credential);
  assert.equal((await call("/api/client-access")).value.access.status, "pending");
  await demo.approve();
  const rows = (await call("/api/run-navigation")).value;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Clearer onboarding copy");
  const detail = (await call(`/api/runs/${rows[0].id}`)).value;
  assert.equal(detail.title, "Clearer onboarding copy");
  assert.equal(detail.result.output, "Updated the Atlas welcome copy.");
  assert.equal((await redeem(demo)).status, 401);
  assert.equal((await call("/api/runs", "POST")).status, 403);
  assert.equal((await call(`/api/runs/${rows[0].id}/archive`, "POST")).status, 403);
  assert.equal((await call("/api/host/clients")).status, 403);
  assert.equal((await call("/api/client-access/requests", "POST")).status, 403);
  assert.equal((await call("/api/client-access/disconnect", "POST")).status, 200);
  assert.notEqual((await call("/api/run-navigation")).status, 200);
});

await test("expired invitations cannot pair, renewal replaces them and access ends after thirty minutes", async (t) => {
  // Arrange
  let now = 0;
  const demo = await startReviewerDemo("127.0.0.1", () => now);
  t.after(() => demo.close());
  // Act
  now += 301_000;
  const expired = await redeem(demo);
  // Assert
  assert.equal(expired.status, 401);
  const old = { link: demo.link, anchor: demo.anchor };
  await demo.renew();
  assert.equal((await redeem(old)).status, 401);
  const grant = await redeem(demo);
  assert.equal(grant.status, 201);
  await demo.approve();
  const call = phone(demo, grant.value.credential);
  assert.equal((await call("/api/run-navigation")).status, 200);
  now += 30 * 60_000;
  assert.equal((await call("/api/run-navigation")).status, 403);
});

await test("renewal cannot publish another invitation after session expiry", async (t) => {
  // Arrange
  let now = 0;
  const demo = await startReviewerDemo("127.0.0.1", () => now);
  t.after(() => demo.close());
  // Act
  now += 30 * 60_000;
  // Assert
  await assert.rejects(demo.renew(), /expired/i);
});

await test("each reviewer has a private QR and independent world, even across a reset", async (t) => {
  // Arrange
  const first = await startReviewerDemo("127.0.0.1");
  t.after(() => first.close());
  // Act
  const second = await startReviewerDemo("127.0.0.1");
  t.after(() => second.close());
  // Assert
  assert.equal((await stat(first.qr)).mode & 0o777, 0o600);
  assert.ok((await readFile(first.qr, "utf8")).includes("<svg"));
  assert.ok(first.anchor !== second.anchor);
  const a = await redeem(first);
  await first.approve();
  const b = await redeem(second);
  await second.approve();
  const call = phone(second, b.value.credential);
  const id = (await phone(first, a.value.credential)("/api/run-navigation")).value[0].id;
  assert.notEqual((await phone(second, a.value.credential)("/api/run-navigation")).status, 200);
  assert.equal((await call(`/api/runs/${id}`)).status, 403);
  await first.close();
  await assert.rejects(stat(first.qr), { code: "ENOENT" });
  await assert.rejects(phone(first, a.value.credential)("/api/run-navigation"));
  const fresh = await startReviewerDemo("127.0.0.1");
  t.after(() => fresh.close());
  assert.notEqual((await phone(fresh, a.value.credential)("/api/run-navigation")).status, 200);
  assert.equal((await redeem(fresh)).status, 201);
  assert.equal((await call("/api/run-navigation")).value.length, 1);
});

await test("the console refuses wildcard binding and only announces a private file through renewal and shutdown", () => {
  // Arrange
  function run(ip) {
    return spawnSync(
      process.execPath,
      ["--conditions=factory-source", "scripts/dev/reviewer-demo.ts", ip],
      { input: "renew\nquit\n", encoding: "utf8", timeout: 30000 },
    );
  }
  // Act
  const wildcard = run("0.0.0.0");
  const local = run("127.0.0.1");
  // Assert
  assert.equal(wildcard.status, 1);
  assert.equal(local.status, 0);
  assert.ok(local.stdout.includes("Renewed"));
  assert.ok(!/agenteasel:\/\/|token=|<svg|Bearer /i.test(local.stdout + local.stderr));
});
