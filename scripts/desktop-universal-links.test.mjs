import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { parse } from "yaml";
import { createServer } from "node:http";
import { definitionLink } from "../packages/contracts/src/links.ts";

const root = new URL("../", import.meta.url);
const workflow = (name) => parse(readFileSync(new URL(`.github/workflows/${name}`, root), "utf8"));

await test("the handoff HTTP request excludes every definition and server identity from the fragment", async (context) => {
  // Arrange
  let received;
  const server = createServer((request, response) => {
    received = request.url;
    response.end("Private target stays on the client.");
  });
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const link = definitionLink(
    { kind: "flow", id: "private-flow", serverId: "private-server", projectId: "private-project" },
    "Private name",
  );
  const url = new URL(link.url);
  url.protocol = "http:";
  url.hostname = "127.0.0.1";
  url.port = String(address.port);
  // Act
  const reply = await fetch(url);
  await reply.text();
  // Assert
  assert.equal(received, "/open");
  assert.ok(url.hash.includes("private-flow"));
  assert.ok(url.hash.includes("private-server"));
  assert.ok(url.hash.includes("private-project"));
});

await test("signed beta and release require the associated-domains profile through the shared private signing step", () => {
  // Arrange
  const build = workflow("desktop-build.yml");
  const beta = workflow("beta.yml");
  const release = workflow("release.yml");
  // Act
  const signing = build.jobs["build-macos"].steps.find(
    (step) => step.name === "Build, sign and notarize",
  );
  const cleanup = build.jobs["build-macos"].steps.find(
    (step) => step.if === "always()" && step.name === "Remove signing support files",
  );
  const verify = build.jobs["build-macos"].steps.find(
    (step) => step.name === "Verify packaged application",
  );
  // Assert
  assert.equal(build.on.workflow_call.secrets.MAC_PROVISIONING_PROFILE.required, true);
  assert.equal(
    beta.jobs["build-macos"].secrets.MAC_PROVISIONING_PROFILE,
    "${{ secrets.MAC_PROVISIONING_PROFILE }}",
  );
  assert.equal(
    release.jobs["build-macos"].secrets.MAC_PROVISIONING_PROFILE,
    "${{ secrets.MAC_PROVISIONING_PROFILE }}",
  );
  assert.equal(
    signing.env.MAC_PROVISIONING_PROFILE_BASE64,
    "${{ secrets.MAC_PROVISIONING_PROFILE }}",
  );
  assert.match(
    signing.run,
    /export FACTORY_MAC_PROVISIONING_PROFILE="\$RUNNER_TEMP\/agenteasel\.provisionprofile"/,
  );
  assert.match(
    signing.run,
    /umask 077; printf '%s' "\$MAC_PROVISIONING_PROFILE_BASE64" \| base64 -D/,
  );
  assert.match(cleanup.run, /"\$RUNNER_TEMP\/agenteasel\.provisionprofile"/);
  assert.match(verify.run, /Contents\/embedded\.provisionprofile/);
  assert.match(verify.run, /F83XY5TCSS\.app\.agenteasel\.desktop/);
  assert.match(verify.run, /applinks:agenteasel\.app/);
});

function packagingConfig(work, settings = {}) {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const {default:c}=await import(process.argv[1]); console.log(JSON.stringify({profile:c.mac.provisioningProfile,identity:c.mac.identity,main:c.mac.entitlements,inherit:c.mac.entitlementsInherit,activities:c.mac.extendInfo?.NSUserActivityTypes,protocols:c.protocols}));",
      pathToFileURL(join(work, "config.mjs")).href,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        CSC_LINK: "",
        CSC_NAME: "",
        APPLE_API_KEY: "",
        FACTORY_MAC_PROVISIONING_PROFILE: "",
        ...settings,
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

await test("desktop packaging consumes the configured profile without requiring one for unsigned developer packages", (context) => {
  // Arrange
  const work = mkdtempSync(join(tmpdir(), "agenteasel-link-config-"));
  context.after(() => rmSync(work, { recursive: true, force: true }));
  mkdirSync(join(work, "scripts"));
  mkdirSync(join(work, "stage"));
  cpSync(new URL("apps/desktop/electron-builder.config.mjs", root), join(work, "config.mjs"));
  cpSync(new URL("apps/desktop/scripts/notarize.mjs", root), join(work, "scripts/notarize.mjs"));
  writeFileSync(
    join(work, "stage/package.json"),
    JSON.stringify({
      factoryBuild: { version: "1.1.0", baseVersion: "1.1.0", channel: "development" },
    }),
  );
  // Act
  const signed = packagingConfig(work, {
    CSC_NAME: "fixture-not-a-certificate",
    FACTORY_MAC_PROVISIONING_PROFILE: "/fixture/profile.provisionprofile",
  });
  const unsigned = packagingConfig(work);
  // Assert
  assert.deepEqual(signed, {
    profile: "/fixture/profile.provisionprofile",
    main: "resources/entitlements.mac.plist",
    inherit: "resources/entitlements.mac.inherit.plist",
    activities: ["NSUserActivityTypeBrowsingWeb"],
  });
  assert.deepEqual(unsigned, {
    identity: "-",
    main: "resources/entitlements.mac.inherit.plist",
    inherit: "resources/entitlements.mac.inherit.plist",
    activities: ["NSUserActivityTypeBrowsingWeb"],
  });
  const entitlements = (path) => readFileSync(new URL(`apps/desktop/${path}`, root), "utf8");
  const main = entitlements(signed.main);
  const helper = entitlements(signed.inherit);
  const developer = entitlements(unsigned.main);
  assert.match(
    main,
    /<key>com\.apple\.application-identifier<\/key>\s*<string>F83XY5TCSS\.app\.agenteasel\.desktop<\/string>/,
  );
  assert.match(
    main,
    /<key>com\.apple\.developer\.associated-domains<\/key>\s*<array>\s*<string>applinks:agenteasel\.app<\/string>\s*<\/array>/,
  );
  assert.doesNotMatch(helper, /com\.apple\.(application-identifier|developer\.associated-domains)/);
  assert.deepEqual(developer, helper);
  const signedChannel = (channel) => {
    writeFileSync(
      join(work, "stage/package.json"),
      JSON.stringify({
        factoryBuild: { version: "1.1.0", baseVersion: "1.1.0", channel },
      }),
    );
    return packagingConfig(work, {
      CSC_NAME: "fixture-not-a-certificate",
      FACTORY_MAC_PROVISIONING_PROFILE: "/fixture/profile.provisionprofile",
    });
  };
  assert.deepEqual(signedChannel("beta"), signed);
  assert.deepEqual(signedChannel("release"), signed);
});
