import { createPrivateKey, sign } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const tokenUrl = "https://oauth2.googleapis.com/token";
const packageUrl =
  "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/app.agenteasel.mobile/deviceTierConfigs?pageSize=1";

function failure(stage, code, message) {
  return { ok: false, stage, code, message };
}

function httpFailure(stage, status) {
  let code = "provider-http-failed";
  let message =
    "Check Google service availability, API enablement and quota in the intended Cloud project. Retry later for throttling or server errors; no automatic retry was made.";
  if (status === 401 || (stage === "authentication" && status === 400)) {
    code = "authentication-failed";
    message =
      "Have the credential owner check service-account key validity, revocation, OAuth scope and runner clock. Token acquisition is not proof of Play access.";
  } else if (status === 403) {
    code = "authorization-failed";
    message =
      "Have the owner verify API enablement, service-account invitation, expiry and package-scoped read-only Play permissions. Do not grant edit or release access to make this probe pass.";
  } else if (stage === "package-read" && status === 404) {
    code = "package-unavailable";
    message =
      "Have the owner check the existing package registration, selected developer account, app state and read access. Not found is ambiguous and does not establish that the package is unregistered.";
  } else if (status >= 200 && status < 300) {
    code = "provider-response-invalid";
    message =
      "Google did not return the documented HTTP 200 response. Check the API contract before retrying.";
  }
  return { ...failure(stage, code, message), httpStatus: status };
}

function invalidResponse(stage) {
  return failure(
    stage,
    "provider-response-invalid",
    "Google returned an unexpected response. Check service health and the documented API contract; response bodies are deliberately omitted.",
  );
}

async function fetchJson(fetchImpl, url, options, stage) {
  const response = await fetchImpl(url, options);
  if (response.status !== 200) return { error: httpFailure(stage, response.status) };
  try {
    return { data: await response.json() };
  } catch {
    return { error: invalidResponse(stage) };
  }
}

async function requestJson(transport, url, options, stage) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Request timed out"));
    }, transport.timeoutMs);
  });
  try {
    return await Promise.race([
      fetchJson(
        transport.fetchImpl,
        url,
        { ...options, redirect: "error", signal: controller.signal },
        stage,
      ),
      deadline,
    ]);
  } catch {
    const timedOut = controller.signal.aborted;
    return {
      error: failure(
        stage,
        timedOut ? "timeout" : "network-failed",
        timedOut
          ? "Google did not complete the request within the deadline. Check service health and runner connectivity before retrying."
          : "The Google request failed before a usable response. Check runner DNS, TLS and outbound HTTPS; redirects are not followed.",
      ),
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

function validToken(data) {
  return (
    typeof data?.access_token === "string" &&
    /^[a-zA-Z0-9._~+/-]+=*$/.test(data.access_token) &&
    data.token_type === "Bearer" &&
    Number.isFinite(data.expires_in) &&
    data.expires_in > 0
  );
}

function objectOf(fields, required = []) {
  return (data) =>
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    required.every((key) => Object.hasOwn(data, key)) &&
    Object.entries(data).every(([key, value]) => Object.hasOwn(fields, key) && fields[key](value));
}

const string = (value) => typeof value === "string";
const listOf = (validate) => (value) => Array.isArray(value) && value.every(validate);
const int64 = (value) =>
  string(value) &&
  /^-?(0|[1-9]\d{0,18})$/.test(value) &&
  BigInt(value) >= -(2n ** 63n) &&
  BigInt(value) < 2n ** 63n;
const deviceId = objectOf({ buildBrand: string, buildDevice: string });
const systemFeature = objectOf({ name: string });
const deviceSelector = objectOf({
  deviceRam: objectOf({ minBytes: int64, maxBytes: int64 }),
  includedDeviceIds: listOf(deviceId),
  excludedDeviceIds: listOf(deviceId),
  requiredSystemFeatures: listOf(systemFeature),
  forbiddenSystemFeatures: listOf(systemFeature),
  systemOnChips: listOf(
    objectOf({ manufacturer: string, model: string }, ["manufacturer", "model"]),
  ),
});
const validList = objectOf({
  deviceTierConfigs: listOf(
    objectOf(
      {
        deviceTierConfigId: int64,
        deviceGroups: listOf(objectOf({ name: string, deviceSelectors: listOf(deviceSelector) })),
        deviceTierSet: objectOf({
          deviceTiers: listOf(
            objectOf({
              deviceGroupNames: listOf(string),
              level: (value) => Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31,
            }),
          ),
        }),
        userCountrySets: listOf(objectOf({ name: string, countryCodes: listOf(string) })),
      },
      ["deviceTierConfigId"],
    ),
  ),
  nextPageToken: string,
});

function readAccount(env) {
  const account = JSON.parse(env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON);
  const email = /^[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-z][a-z0-9-]*\.iam\.gserviceaccount\.com$/;
  const project = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  if (
    account?.type !== "service_account" ||
    !email.test(account.client_email) ||
    !email.test(env.GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT) ||
    !project.test(account.project_id) ||
    !project.test(env.GOOGLE_PLAY_EXPECTED_PROJECT_ID) ||
    account.token_uri !== tokenUrl ||
    !/^[a-zA-Z0-9_-]+$/.test(account.private_key_id ?? "")
  ) {
    throw new Error("Invalid service account configuration");
  }
  const key = createPrivateKey(account.private_key);
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) {
    throw new Error("Invalid service account key");
  }
  return account;
}

function assertionFor(account, now) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issuedAt = Math.floor(now() / 1000);
  const unsigned = [
    encode({ alg: "RS256", typ: "JWT", kid: account.private_key_id }),
    encode({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: tokenUrl,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  ].join(".");
  return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), account.private_key).toString("base64url")}`;
}

export async function runGooglePlayPreflight(
  env,
  { fetchImpl = fetch, now = Date.now, timeoutMs = 10000 } = {},
) {
  const required = [
    "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON",
    "GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT",
    "GOOGLE_PLAY_EXPECTED_PROJECT_ID",
    "GOOGLE_PLAY_PACKAGE_NAME",
  ];
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    return {
      ok: false,
      stage: "configuration",
      code: "configuration-missing",
      message: `Set protected environment configuration: ${missing.join(", ")}.`,
    };
  }
  let account;
  try {
    account = readAccount(env);
  } catch {
    return failure(
      "configuration",
      "configuration-invalid",
      "Check service-account JSON (type, email, project, token_uri and RSA private key) and the expected identity variables in the protected environment; do not print their values.",
    );
  }
  if (
    account.client_email !== env.GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT ||
    account.project_id !== env.GOOGLE_PLAY_EXPECTED_PROJECT_ID ||
    account.client_email.split("@")[1] !== `${account.project_id}.iam.gserviceaccount.com` ||
    env.GOOGLE_PLAY_PACKAGE_NAME !== "app.agenteasel.mobile"
  ) {
    return failure(
      "configuration",
      "identity-mismatch",
      "The configured identity, project or package differs from the intended target. Have the owner reconcile the protected environment against their ownership record before retrying.",
    );
  }
  const token = await requestJson(
    { fetchImpl, timeoutMs },
    tokenUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: assertionFor(account, now),
      }).toString(),
    },
    "authentication",
  );
  if (token.error) return token.error;
  if (!validToken(token.data)) return invalidResponse("authentication");
  const read = await requestJson(
    { fetchImpl, timeoutMs },
    packageUrl,
    { method: "GET", headers: { Authorization: `Bearer ${token.data.access_token}` } },
    "package-read",
  );
  if (read.error) return read.error;
  if (!validList(read.data)) return invalidResponse("package-read");
  return {
    ok: true,
    stage: "package-read",
    code: "package-read-confirmed",
    message:
      "The device-tier list GET succeeded for the intended package. This does not prove ownership, signing, upload access or release readiness.",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await runGooglePlayPreflight(process.env);
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}
