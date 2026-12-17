import { createPrivateKey, sign } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const bundleId = "app.agenteasel.mobile";
const endpoint = new URL("https://api.appstoreconnect.apple.com/v1/apps");
endpoint.searchParams.set("filter[bundleId]", bundleId);

function failure(code, message) {
  return { ok: false, code, message };
}

function createToken(env, now) {
  const advice = "Check the apple-store-access environment's team API key with Sales role.";
  if (
    [env.APPLE_KEY_ID, env.APPLE_ISSUER_ID, env.APPLE_PRIVATE_KEY].some(
      (value) => typeof value !== "string" || !value.trim(),
    )
  ) {
    return failure("missing_credentials", `Missing Apple credentials. ${advice}`);
  }
  let key;
  try {
    if (
      !/^[A-Z0-9]{10}$/.test(env.APPLE_KEY_ID) ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(env.APPLE_ISSUER_ID)
    ) {
      throw new Error("Invalid metadata");
    }
    key = createPrivateKey(env.APPLE_PRIVATE_KEY);
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      throw new Error("Expected P-256");
    }
  } catch {
    return failure(
      "invalid_credentials",
      `Invalid key ID, issuer ID or P-256 private key. ${advice}`,
    );
  }
  const iat = Math.floor(now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = [
    encode({ alg: "ES256", kid: env.APPLE_KEY_ID, typ: "JWT" }),
    encode({
      iss: env.APPLE_ISSUER_ID,
      iat,
      exp: iat + 300,
      aud: "appstoreconnect-v1",
      scope: ["GET /v1/apps?filter[bundleId]=app.agenteasel.mobile"],
    }),
  ].join(".");
  const signature = sign("sha256", Buffer.from(unsigned), {
    key,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${unsigned}.${signature}`;
}

export async function preflight(env, { fetch = globalThis.fetch, now = Date.now } = {}) {
  const token = createToken(env, now);
  if (typeof token !== "string") return token;
  let response;
  try {
    response = await fetch(endpoint.href, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
  } catch {
    return failure(
      "network_failed",
      "Apple request failed: check network, DNS, TLS and timeout, then retry manually.",
    );
  }
  if (response.status === 401) {
    return failure(
      "authentication_failed",
      "Apple authentication failed (HTTP 401). Check issuer/key pairing, revoked keys and runner clock.",
    );
  }
  if (response.status === 403) {
    return failure(
      "authorization_failed",
      "Apple authorization failed (HTTP 403). Confirm team API access and the key's Sales role.",
    );
  }
  if (response.status !== 200) {
    return failure(
      "request_failed",
      `Apple request failed (HTTP ${response.status}). Check Apple service availability and retry manually; a 404 does not prove app ownership.`,
    );
  }
  let body;
  try {
    body = await response.json();
  } catch (error) {
    return error instanceof SyntaxError
      ? failure(
          "malformed_response",
          "Apple response is not valid JSON. Check Apple service status and retry; do not record access as verified.",
        )
      : failure(
          "network_failed",
          "Apple response was interrupted. Check network and timeout, then retry manually.",
        );
  }
  if (!Array.isArray(body?.data) || body.errors || body.data.length > 1) {
    return failure(
      "malformed_response",
      "Apple response has an unexpected app record shape. Check the API contract before retrying.",
    );
  }
  if (body.data.length === 0) {
    return failure(
      "app_missing",
      "No visible app record for app.agenteasel.mobile. Ask the owner to check the existing registration and team; do not create a replacement.",
    );
  }
  const app = body.data[0];
  if (
    app?.type !== "apps" ||
    typeof app.id !== "string" ||
    !app.id ||
    typeof app.attributes?.bundleId !== "string"
  ) {
    return failure(
      "malformed_response",
      "Apple response lacks a valid app record ID, type or bundle ID. Check the API contract before retrying.",
    );
  }
  if (app.attributes.bundleId !== bundleId) {
    return failure(
      "app_mismatch",
      "Apple returned a mismatched app record. Confirm the intended team and existing app.agenteasel.mobile registration; do not create a replacement.",
    );
  }
  return {
    ok: true,
    code: "verified",
    message:
      "Read-only access to the existing app.agenteasel.mobile record verified; signing and publishing remain unverified.",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const trusted =
    env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    env.GITHUB_REF === "refs/heads/main" &&
    /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? "");
  const result = trusted
    ? await preflight(env)
    : failure(
        "untrusted_dispatch",
        "Apple preflight accepts only manual dispatches at refs/heads/main with an immutable dispatch commit.",
      );
  console.log(JSON.stringify(result));
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `## Apple store access preflight\n\n${result.code}: ${result.message}\n` +
        (trusted ? `\nDispatch commit: ${env.GITHUB_SHA}\n` : ""),
    );
  }
  process.exitCode = result.ok ? 0 : 1;
}
