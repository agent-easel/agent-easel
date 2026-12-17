import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { runGooglePlayPreflight } from "./google-play-preflight.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = {
  type: "service_account",
  project_id: "offline-project",
  client_email: "preflight@offline-project.iam.gserviceaccount.com",
  private_key_id: "offline-key",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  token_uri: "https://oauth2.googleapis.com/token",
};
const configuredEnv = {
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify(account),
  GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT: account.client_email,
  GOOGLE_PLAY_EXPECTED_PROJECT_ID: account.project_id,
  GOOGLE_PLAY_PACKAGE_NAME: "app.agenteasel.mobile",
};
const now = () => Date.UTC(2026, 11, 17, 8);

function provider(responses) {
  const requests = [];
  return {
    requests,
    fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      return responses[requests.length - 1];
    },
  };
}

function stageResponses(stage, response) {
  const responses = [response];
  if (stage === "package-read") {
    responses.unshift(
      Response.json({ access_token: "offline-token", token_type: "Bearer", expires_in: 3600 }),
    );
  }
  return responses;
}

function stalled(signal) {
  assert.ok(signal, "request needs an abort signal");
  return new Promise((_, reject) =>
    signal.addEventListener("abort", () => reject(new Error("offline abort"))),
  );
}

function brokenTransport(stage, mode) {
  const requests = [];
  return {
    requests,
    fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      if (stage === "package-read" && requests.length === 1) {
        return Response.json({
          access_token: "offline-token",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }
      if (mode === "network") throw new Error("provider-secret offline-token preflight@");
      if (mode === "body") return { status: 200, json: () => stalled(options.signal) };
      return stalled(options.signal);
    },
  };
}

await test("missing Google configuration fails before contacting the provider", async () => {
  // Arrange
  const requests = [];
  const fetchImpl = (...args) => requests.push(args);

  // Act
  const result = await runGooglePlayPreflight({}, { fetchImpl });

  // Assert
  assert.equal(result.ok, false);
  assert.equal(result.code, "configuration-missing");
  assert.match(result.message, /GOOGLE_PLAY_SERVICE_ACCOUNT_JSON/);
  assert.deepEqual(requests, []);
});

await test("success acquires a scoped token then reads only the intended package without an edit", async () => {
  // Arrange
  const transport = provider([
    Response.json({ access_token: "offline-token", token_type: "Bearer", expires_in: 3600 }),
    Response.json({}),
  ]);

  // Act
  const result = await runGooglePlayPreflight(configuredEnv, { ...transport, now });
  const [token, read] = transport.requests;
  const assertion = new URLSearchParams(token.body).get("assertion");
  const [header, claims, signature] = assertion.split(".");

  // Assert
  assert.equal(result.ok, true);
  assert.equal(result.code, "package-read-confirmed");
  assert.equal(result.stage, "package-read");
  assert.match(result.message, /does not prove ownership|not prove ownership/);
  assert.equal(transport.requests.length, 2);
  assert.equal(token.url, "https://oauth2.googleapis.com/token");
  assert.equal(token.method, "POST");
  assert.equal(token.redirect, "error");
  assert.equal(
    new URLSearchParams(token.body).get("grant_type"),
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), {
    alg: "RS256",
    typ: "JWT",
    kid: "offline-key",
  });
  assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url")), {
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1797494400,
    exp: 1797498000,
  });
  assert.equal(
    verify(
      "RSA-SHA256",
      Buffer.from(`${header}.${claims}`),
      publicKey,
      Buffer.from(signature, "base64url"),
    ),
    true,
  );
  assert.equal(
    read.url,
    "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/app.agenteasel.mobile/deviceTierConfigs?pageSize=1",
  );
  assert.equal(read.method, "GET");
  assert.equal(read.body, undefined);
  assert.equal(read.redirect, "error");
  assert.equal(read.headers.Authorization, "Bearer offline-token");
  assert.doesNotMatch(JSON.stringify(result), /offline-token|offline-key|PRIVATE KEY|preflight@/);
});

for (const [description, { overrides, code }] of Object.entries({
  "malformed JSON": {
    overrides: { GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: "{private-secret" },
    code: "configuration-invalid",
  },
  "non-object JSON": {
    overrides: { GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: "null" },
    code: "configuration-invalid",
  },
  "wrong credential type": {
    overrides: {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...account, type: "authorized_user" }),
    },
    code: "configuration-invalid",
  },
  "invalid private key": {
    overrides: {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
        ...account,
        private_key: "private-secret",
      }),
    },
    code: "configuration-invalid",
  },
  "wrong token endpoint": {
    overrides: {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
        ...account,
        token_uri: "https://untrusted.invalid/token",
      }),
    },
    code: "configuration-invalid",
  },
  "invalid expected email": {
    overrides: { GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT: "private-secret\ninjection" },
    code: "configuration-invalid",
  },
  "invalid project": {
    overrides: { GOOGLE_PLAY_EXPECTED_PROJECT_ID: "../../private-secret" },
    code: "configuration-invalid",
  },
  "different service identity": {
    overrides: {
      GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT: "other@offline-project.iam.gserviceaccount.com",
    },
    code: "identity-mismatch",
  },
  "different project": {
    overrides: { GOOGLE_PLAY_EXPECTED_PROJECT_ID: "another-project" },
    code: "identity-mismatch",
  },
  "email project differs from both matching project IDs": {
    overrides: {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
        ...account,
        project_id: "another-project",
      }),
      GOOGLE_PLAY_EXPECTED_PROJECT_ID: "another-project",
    },
    code: "identity-mismatch",
  },
  "both matching emails differ from the JSON project": {
    overrides: {
      GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
        ...account,
        client_email: "other@another-project.iam.gserviceaccount.com",
      }),
      GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT: "other@another-project.iam.gserviceaccount.com",
    },
    code: "identity-mismatch",
  },
  "different package": {
    overrides: { GOOGLE_PLAY_PACKAGE_NAME: "app.someoneelse.mobile" },
    code: "identity-mismatch",
  },
})) {
  await test(`${description} is rejected locally with redacted corrective guidance`, async () => {
    // Arrange
    const transport = provider([]);

    // Act
    const result = await runGooglePlayPreflight({ ...configuredEnv, ...overrides }, transport);

    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.stage, "configuration");
    assert.equal(result.code, code);
    assert.ok(result.message.length > 30);
    assert.deepEqual(transport.requests, []);
    assert.doesNotMatch(
      JSON.stringify(result),
      /private-secret|PRIVATE KEY|preflight@|someoneelse|offline-project|another-project|other@/,
    );
  });
}

for (const [description, payload] of Object.entries({
  "unrelated envelope": { message: "provider-secret" },
  "unrelated envelope beside list": { deviceTierConfigs: [], message: "provider-secret" },
  "array envelope": [],
  "empty member": { deviceTierConfigs: [{}] },
  "unrelated member": { deviceTierConfigs: [{ message: "provider-secret" }] },
  "numeric ID": { deviceTierConfigs: [{ deviceTierConfigId: 123 }] },
  "non-integer ID": { deviceTierConfigs: [{ deviceTierConfigId: "provider-secret" }] },
  "out-of-range ID": { deviceTierConfigs: [{ deviceTierConfigId: "9223372036854775808" }] },
  "null ID": { deviceTierConfigs: [{ deviceTierConfigId: null }] },
  "null page token": { nextPageToken: null },
  "numeric page token": { nextPageToken: 123 },
  "null list field": { deviceTierConfigs: null },
})) {
  await test(`${description} returns only a redacted invalid-response diagnostic`, async () => {
    // Arrange
    const transport = provider(stageResponses("package-read", Response.json(payload)));

    // Act
    const result = await runGooglePlayPreflight(configuredEnv, transport);

    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.stage, "package-read");
    assert.equal(result.code, "provider-response-invalid");
    assert.equal(transport.requests.length, 2);
    assert.doesNotMatch(JSON.stringify(result), /provider-secret|9223372036854775808|123/);
  });
}

for (const fields of [
  { deviceGroups: {} },
  { deviceGroups: [null] },
  { deviceGroups: [{ name: 1 }] },
  { deviceGroups: [{ deviceSelectors: {} }] },
  { deviceGroups: [{ deviceSelectors: [{ deviceRam: { minBytes: 1 } }] }] },
  { deviceGroups: [{ deviceSelectors: [{ deviceRam: { maxBytes: "invalid" } }] }] },
  { deviceGroups: [{ deviceSelectors: [{ includedDeviceIds: [{ buildBrand: 1 }] }] }] },
  { deviceGroups: [{ deviceSelectors: [{ excludedDeviceIds: [{ buildDevice: null }] }] }] },
  { deviceGroups: [{ deviceSelectors: [{ requiredSystemFeatures: [{ name: 1 }] }] }] },
  { deviceGroups: [{ deviceSelectors: [{ forbiddenSystemFeatures: [null] }] }] },
  { deviceGroups: [{ deviceSelectors: [{ systemOnChips: [{ manufacturer: "Google" }] }] }] },
  {
    deviceGroups: [
      { deviceSelectors: [{ systemOnChips: [{ manufacturer: 1, model: "Tensor" }] }] },
    ],
  },
  { deviceTierSet: [] },
  { deviceTierSet: { deviceTiers: [{ level: 1.5 }] } },
  { deviceTierSet: { deviceTiers: [{ level: "1" }] } },
  { deviceTierSet: { deviceTiers: [{ deviceGroupNames: [1] }] } },
  { userCountrySets: {} },
  { userCountrySets: [{ name: 1 }] },
  { userCountrySets: [{ countryCodes: [null] }] },
]) {
  await test(`malformed config fields are rejected: ${JSON.stringify(fields)}`, async () => {
    // Arrange
    const transport = provider(
      stageResponses(
        "package-read",
        Response.json({ deviceTierConfigs: [{ deviceTierConfigId: "123", ...fields }] }),
      ),
    );

    // Act
    const result = await runGooglePlayPreflight(configuredEnv, transport);

    // Assert
    assert.equal(result.code, "provider-response-invalid");
    assert.equal(result.ok, false);
    assert.equal(result.stage, "package-read");
    assert.equal(transport.requests.length, 2);
    assert.doesNotMatch(JSON.stringify(result), /deviceTierConfigId|123|Tensor/);
  });
}

for (const [stage, status, code] of [
  ["authentication", 400, "authentication-failed"],
  ["authentication", 401, "authentication-failed"],
  ["authentication", 403, "authorization-failed"],
  ["authentication", 429, "provider-http-failed"],
  ["authentication", 503, "provider-http-failed"],
  ["package-read", 401, "authentication-failed"],
  ["package-read", 403, "authorization-failed"],
  ["package-read", 404, "package-unavailable"],
  ["package-read", 429, "provider-http-failed"],
  ["package-read", 500, "provider-http-failed"],
]) {
  await test(`${stage} HTTP ${status} fails without exposing provider diagnostics or continuing`, async () => {
    // Arrange
    const responses = stageResponses(
      stage,
      new Response("provider-secret offline-token preflight@", { status }),
    );
    const transport = provider(responses);

    // Act
    const result = await runGooglePlayPreflight(configuredEnv, transport);

    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.stage, stage);
    assert.equal(result.code, code);
    assert.equal(result.httpStatus, status);
    assert.equal(transport.requests.length, responses.length);
    assert.ok(result.message.length > 30);
    assert.doesNotMatch(
      JSON.stringify(result),
      /provider-secret|offline-token|preflight@|PRIVATE KEY/,
    );
  });
}

for (const [description, { stage, response }] of Object.entries({
  "non-JSON token": { stage: "authentication", response: () => new Response("provider-secret") },
  "missing token": { stage: "authentication", response: () => Response.json({}) },
  "wrong token type": {
    stage: "authentication",
    response: () =>
      Response.json({ access_token: "offline-token", token_type: "MAC", expires_in: 3600 }),
  },
  "expired token": {
    stage: "authentication",
    response: () =>
      Response.json({ access_token: "offline-token", token_type: "Bearer", expires_in: 0 }),
  },
  "invalid token characters": {
    stage: "authentication",
    response: () =>
      Response.json({ access_token: "offline-token\n", token_type: "Bearer", expires_in: 3600 }),
  },
  "non-JSON list": { stage: "package-read", response: () => new Response("provider-secret") },
  "null list": { stage: "package-read", response: () => Response.json(null) },
  "wrong list shape": {
    stage: "package-read",
    response: () => Response.json({ deviceTierConfigs: {} }),
  },
  "invalid list member": {
    stage: "package-read",
    response: () => Response.json({ deviceTierConfigs: [null] }),
  },
  "provider error with HTTP 200": {
    stage: "package-read",
    response: () => Response.json({ error: "provider-secret" }),
  },
  "empty HTTP body": { stage: "package-read", response: () => new Response(null, { status: 204 }) },
})) {
  await test(`${description} is not evidence of successful ${stage}`, async () => {
    // Arrange
    const responses = stageResponses(stage, response());
    const transport = provider(responses);

    // Act
    const result = await runGooglePlayPreflight(configuredEnv, transport);

    // Assert
    assert.equal(result.ok, false);
    assert.equal(result.stage, stage);
    assert.equal(result.code, "provider-response-invalid");
    assert.equal(transport.requests.length, responses.length);
    assert.doesNotMatch(
      JSON.stringify(result),
      /provider-secret|offline-token|preflight@|PRIVATE KEY/,
    );
  });
}

for (const stage of ["authentication", "package-read"]) {
  for (const mode of ["network", "headers", "body"]) {
    const expectedCode = mode === "network" ? "network-failed" : "timeout";
    const expectedRequests = stage === "authentication" ? 1 : 2;
    await test(`${stage} ${mode} failure is bounded, redacted and does not continue`, async () => {
      // Arrange
      const transport = brokenTransport(stage, mode);

      // Act
      const result = await runGooglePlayPreflight(configuredEnv, { ...transport, timeoutMs: 10 });

      // Assert
      assert.equal(result.ok, false);
      assert.equal(result.stage, stage);
      assert.equal(result.code, expectedCode);
      assert.equal(transport.requests.length, expectedRequests);
      assert.ok(result.message.length > 30);
      assert.doesNotMatch(
        JSON.stringify(result),
        /provider-secret|offline-token|preflight@|PRIVATE KEY/,
      );
    });
  }
}

for (const payload of [
  {},
  { nextPageToken: "private-next-page" },
  { deviceTierConfigs: [], nextPageToken: "" },
  { deviceTierConfigs: [] },
  { deviceTierConfigs: [{ deviceTierConfigId: "123" }], nextPageToken: "private-next-page" },
  {
    deviceTierConfigs: [
      {
        deviceTierConfigId: "9223372036854775807",
        deviceGroups: [
          {
            name: "test-group",
            deviceSelectors: [
              {
                deviceRam: { minBytes: "0", maxBytes: "8589934592" },
                includedDeviceIds: [{ buildBrand: "brand", buildDevice: "device" }],
                excludedDeviceIds: [],
                requiredSystemFeatures: [{ name: "feature" }],
                forbiddenSystemFeatures: [],
                systemOnChips: [{ manufacturer: "Google", model: "Tensor" }],
              },
            ],
          },
        ],
        deviceTierSet: { deviceTiers: [{ deviceGroupNames: ["test-group"], level: 1 }] },
        userCountrySets: [{ name: "test-countries", countryCodes: ["IT", "GE"] }],
      },
    ],
  },
  {
    deviceTierConfigs: [
      { deviceTierConfigId: "0", deviceGroups: [], deviceTierSet: {}, userCountrySets: [] },
    ],
  },
]) {
  await test("a valid device-tier list page succeeds without reading more pages or logging contents", async () => {
    // Arrange
    const transport = provider(stageResponses("package-read", Response.json(payload)));

    // Act
    const result = await runGooglePlayPreflight(configuredEnv, transport);

    // Assert
    assert.equal(result.ok, true);
    assert.equal(transport.requests.length, 2);
    assert.doesNotMatch(JSON.stringify(result), /private-next-page|deviceTierConfigId|123/);
  });
}

await test("the command fails with a redacted JSON diagnostic when the environment is not configured", () => {
  // Arrange
  const script = new URL("./google-play-preflight.mjs", import.meta.url);

  // Act
  const result = spawnSync(process.execPath, [script.pathname], { env: {}, encoding: "utf8" });
  const diagnostic = JSON.parse(result.stdout);

  // Assert
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "");
  assert.equal(diagnostic.code, "configuration-missing");
});
