import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { preflight } from "./apple-store-preflight.mjs";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const credentials = {
  APPLE_KEY_ID: "TESTKEY123",
  APPLE_ISSUER_ID: "11111111-2222-4333-8444-555555555555",
  APPLE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
};

await test("read-only preflight signs a short-lived team token and queries only the intended app", async () => {
  // Arrange
  let request;
  // Act
  const result = await preflight(credentials, {
    now: () => 1_800_000_000_000,
    fetch: async (url, options) => {
      request = { url: new URL(url), ...options };
      return Response.json({
        data: [
          { type: "apps", id: "123456789", attributes: { bundleId: "app.agenteasel.mobile" } },
        ],
      });
    },
  });
  // Assert
  assert.equal(result.ok, true);
  assert.equal(result.code, "verified");
  assert.equal(
    request.url.origin + request.url.pathname,
    "https://api.appstoreconnect.apple.com/v1/apps",
  );
  assert.equal(request.url.searchParams.get("filter[bundleId]"), "app.agenteasel.mobile");
  assert.equal(request.method, "GET");
  assert.equal(request.redirect, "error");
  assert.ok(request.signal instanceof AbortSignal);
  const token = request.headers.Authorization.slice("Bearer ".length);
  const [header, payload, signature] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), {
    alg: "ES256",
    kid: credentials.APPLE_KEY_ID,
    typ: "JWT",
  });
  assert.deepEqual(JSON.parse(Buffer.from(payload, "base64url")), {
    iss: credentials.APPLE_ISSUER_ID,
    iat: 1_800_000_000,
    exp: 1_800_000_300,
    aud: "appstoreconnect-v1",
    scope: ["GET /v1/apps?filter[bundleId]=app.agenteasel.mobile"],
  });
  assert.equal(
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
    true,
  );
  assert.doesNotMatch(JSON.stringify(result), /123456789|TESTKEY123|PRIVATE KEY|Bearer/);
});

const { privateKey: rsa } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const { privateKey: wrongCurve } = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
for (const { label, overrides, code } of [
  { label: "missing ID", overrides: { APPLE_KEY_ID: "" }, code: "missing_credentials" },
  {
    label: "missing issuer",
    overrides: { APPLE_ISSUER_ID: undefined },
    code: "missing_credentials",
  },
  { label: "missing key", overrides: { APPLE_PRIVATE_KEY: "" }, code: "missing_credentials" },
  {
    label: "invalid ID",
    overrides: { APPLE_KEY_ID: "secret\n::error::injected" },
    code: "invalid_credentials",
  },
  {
    label: "invalid issuer",
    overrides: { APPLE_ISSUER_ID: "secret-issuer" },
    code: "invalid_credentials",
  },
  {
    label: "invalid key",
    overrides: { APPLE_PRIVATE_KEY: "secret-private-key" },
    code: "invalid_credentials",
  },
  {
    label: "RSA key",
    overrides: { APPLE_PRIVATE_KEY: rsa.export({ type: "pkcs8", format: "pem" }) },
    code: "invalid_credentials",
  },
  {
    label: "wrong EC curve",
    overrides: { APPLE_PRIVATE_KEY: wrongCurve.export({ type: "pkcs8", format: "pem" }) },
    code: "invalid_credentials",
  },
]) {
  await test(`${label} fails locally with redacted team credential advice`, async () => {
    // Arrange
    let calls = 0;
    // Act
    const result = await preflight(
      { ...credentials, ...overrides },
      {
        fetch: () => {
          calls++;
          throw new Error("must not request");
        },
      },
    );
    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.match(result.message, /apple-store-access/);
    assert.match(result.message, /team.*Sales/);
    assert.doesNotMatch(JSON.stringify(result), /secret|PRIVATE KEY|TESTKEY123|injected/);
    assert.equal(calls, 0);
  });
}

for (const [overrides, code] of [
  [{ GITHUB_EVENT_NAME: "pull_request" }, "untrusted_dispatch"],
  [{ GITHUB_EVENT_NAME: "pull_request_target" }, "untrusted_dispatch"],
  [{ GITHUB_REF: "refs/heads/feature" }, "untrusted_dispatch"],
  [{ GITHUB_REF: "refs/tags/main" }, "untrusted_dispatch"],
  [{ GITHUB_SHA: "main" }, "untrusted_dispatch"],
  [{ GITHUB_SHA: "" }, "untrusted_dispatch"],
  [{}, "missing_credentials"],
]) {
  await test(`CLI fails closed: ${JSON.stringify(overrides)}`, () => {
    // Arrange
    const trusted = {
      GITHUB_EVENT_NAME: "workflow_dispatch",
      GITHUB_REF: "refs/heads/main",
      GITHUB_SHA: "a".repeat(40),
    };
    // Act
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./apple-store-preflight.mjs", import.meta.url))],
      {
        env: { ...trusted, ...overrides },
        encoding: "utf8",
      },
    );
    const report = JSON.parse(result.stdout);
    // Assert
    assert.equal(result.status, 1, result.stderr);
    assert.equal(report.ok, false);
    assert.equal(report.code, code);
    assert.equal(result.stderr, "");
  });
}

await test("Apple workflow gates secrets on approved main dispatch at its immutable commit", () => {
  // Arrange
  const workflow = parse(
    readFileSync(
      new URL("../.github/workflows/apple-store-preflight.yml", import.meta.url),
      "utf8",
    ),
  );
  // Act
  const { source, preflight: job } = workflow.jobs;
  const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  const run = job.steps.at(-1);
  const unpinned = job.steps.filter((step) => step.uses && !/@[a-f0-9]{40}$/.test(step.uses));
  const unexpectedEnv = job.steps.filter((step) => step !== run && step.env !== undefined);
  const interpolated = job.steps.filter((step) => /\$\{\{/.test(step.run ?? ""));
  // Assert
  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"]);
  assert.deepEqual(workflow.permissions, {});
  assert.equal(source.environment, undefined);
  assert.equal(source.steps.length, 1);
  assert.match(source.steps[0].run, /GITHUB_EVENT_NAME.*workflow_dispatch/);
  assert.match(source.steps[0].run, /GITHUB_REF.*refs\/heads\/main/);
  assert.equal(job.needs, "source");
  assert.equal(
    job.if,
    "${{ github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' }}",
  );
  assert.equal(job.environment, "apple-store-access");
  assert.equal(job["runs-on"], "ubuntu-24.04");
  assert.deepEqual(job.permissions, { contents: "read" });
  assert.equal(checkout.with.ref, "${{ github.sha }}");
  assert.equal(checkout.with["persist-credentials"], false);
  assert.equal(run.run, "node scripts/apple-store-preflight.mjs");
  assert.deepEqual(run.env, {
    APPLE_KEY_ID: "${{ secrets.APPLE_KEY_ID }}",
    APPLE_ISSUER_ID: "${{ secrets.APPLE_ISSUER_ID }}",
    APPLE_PRIVATE_KEY: "${{ secrets.APPLE_PRIVATE_KEY }}",
  });
  assert.deepEqual(unpinned, []);
  assert.deepEqual(unexpectedEnv, []);
  assert.deepEqual(interpolated, []);
});

for (const name of [
  "phone-journeys.yml",
  "mobile-release.yml",
  "phone-e2e.yml",
  "ui-journeys.yml",
]) {
  await test(`${name} stays independent of Apple store credentials`, () => {
    // Arrange
    const url = new URL(`../.github/workflows/${name}`, import.meta.url);
    // Act
    const text = readFileSync(url, "utf8");
    // Assert
    assert.doesNotMatch(text, /APPLE_|apple-store-access|apple-store-preflight/);
  });
}

const app = { type: "apps", id: "123", attributes: { bundleId: "app.agenteasel.mobile" } };
for (const [body, code] of [
  [{ data: [] }, "app_missing"],
  [{ data: [{ ...app, attributes: { bundleId: "other.secret.app" } }] }, "app_mismatch"],
  [{ data: [app, app] }, "malformed_response"],
  [{ data: [{ ...app, type: "users" }] }, "malformed_response"],
  [{ data: [{ ...app, id: "" }] }, "malformed_response"],
  [{ data: [{ ...app, attributes: {} }] }, "malformed_response"],
  [{ data: [null] }, "malformed_response"],
  [{ data: {} }, "malformed_response"],
  [{ errors: [{ detail: "secret detail" }] }, "malformed_response"],
  [null, "malformed_response"],
]) {
  await test(`requires exactly one matching app: ${JSON.stringify(body)}`, async () => {
    // Arrange
    const fetch = async () => Response.json(body);
    // Act
    const result = await preflight(credentials, { fetch });
    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.match(result.message, /record|response/);
    assert.doesNotMatch(JSON.stringify(result), /secret|123/);
  });
}

await test("malformed JSON is rejected without echoing the response", async () => {
  // Arrange
  const fetch = async () => new Response("<html>secret response</html>");
  // Act
  const invalidJson = await preflight(credentials, {
    fetch,
  });
  // Assert
  assert.equal(invalidJson.code, "malformed_response");
  assert.doesNotMatch(JSON.stringify(invalidJson), /secret response/);
});

await test("interrupted response bodies produce redacted network failures", async () => {
  // Arrange
  const stream = new ReadableStream({
    start(controller) {
      controller.error(new TypeError("secret connection reset"));
    },
  });
  // Act
  const interruptedBody = await preflight(credentials, {
    fetch: async () => new Response(stream),
  });
  // Assert
  assert.equal(interruptedBody.code, "network_failed");
  assert.doesNotMatch(JSON.stringify(interruptedBody), /secret connection reset/);
});

for (const [status, code, advice] of [
  [401, "authentication_failed", /issuer|revoked|clock/],
  [403, "authorization_failed", /role|access/],
  [404, "request_failed", /HTTP 404/],
  [429, "request_failed", /HTTP 429/],
  [500, "request_failed", /HTTP 500/],
  [302, "request_failed", /HTTP 302/],
]) {
  await test(`HTTP ${status} provides redacted Apple recovery advice`, async () => {
    // Arrange
    const fetch = async () => new Response("secret-server-body", { status });
    // Act
    const result = await preflight(credentials, {
      fetch,
    });
    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
    assert.match(result.message, advice);
    assert.doesNotMatch(JSON.stringify(result), /secret-server-body|TESTKEY123|PRIVATE KEY/);
  });
}

for (const name of ["Error", "TimeoutError", "AbortError", "TypeError"]) {
  await test(`${name} provides fixed redacted network diagnostics`, async () => {
    // Arrange
    const error = new Error("secret transport detail");
    error.name = name;
    // Act
    const result = await preflight(credentials, {
      fetch: async () => {
        throw error;
      },
    });
    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.code, "network_failed");
    assert.match(result.message, /network|timeout|DNS/);
    assert.doesNotMatch(JSON.stringify(result), /secret transport detail/);
  });
}
