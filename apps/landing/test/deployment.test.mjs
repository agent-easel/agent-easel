import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

await test("Vercel never deploys from Git and the old domain redirects every path", () => {
  // Arrange
  const file = new URL("../vercel.json", import.meta.url);

  // Act
  const config = JSON.parse(readFileSync(file, "utf8"));

  // Assert
  assert.equal(config.git.deploymentEnabled, false);
  assert.deepEqual(config.redirects, [
    {
      source: "/:path*",
      has: [{ type: "host", value: "t3factory.app" }],
      destination: "https://agenteasel.app/:path*",
      permanent: true,
    },
  ]);
  assert.equal(config.rewrites, undefined);
});

function buildLanding(context, env) {
  const output = mkdtempSync(join(tmpdir(), "factory-landing-"));
  context.after(() => rmSync(output, { recursive: true, force: true }));
  const besideTheGateBuildIntoDist = "--bypass-lock";
  execFileSync("pnpm", ["build", "--outDir", output, "--emptyOutDir", besideTheGateBuildIntoDist], {
    cwd: new URL("../", import.meta.url),
    env: { ...process.env, ...env },
  });
  return output;
}

await test("a Vercel build links the published Release it is given, not the root manifest version", (context) => {
  // Arrange
  const version = "9.8.7";

  // Act
  const output = buildLanding(context, {
    VERCEL: "1",
    FACTORY_RELEASE_VERSION: version,
    FACTORY_SITE_URL: "https://agenteasel.app/",
  });

  // Assert
  const html = readFileSync(join(output, "index.html"), "utf8");
  assert.ok(html.includes('<link rel="canonical" href="https://agenteasel.app/"'));
  assert.ok(html.includes('<meta property="og:url" content="https://agenteasel.app/"'));
  assert.ok(
    html.includes('<meta property="og:image" content="https://agenteasel.app/og-image.png"'),
  );
  assert.ok(
    html.includes('<meta name="twitter:image" content="https://agenteasel.app/og-image.png"'),
  );
  assert.ok(html.includes(`/releases/download/v${version}/AgentEasel-${version}-arm64.dmg`));
  assert.ok(html.includes(`/releases/download/v${version}/SHA256SUMS.txt`));
  assert.ok(
    readFileSync(join(output, "robots.txt"), "utf8").includes(
      "Sitemap: https://agenteasel.app/sitemap.xml",
    ),
  );
  assert.ok(
    readFileSync(join(output, "sitemap.xml"), "utf8").includes(
      "<loc>https://agenteasel.app/</loc>",
    ),
  );
});

await test("a Vercel build without a published Release version fails instead of linking a draft", (context) => {
  // Arrange
  const env = { VERCEL: "1", FACTORY_RELEASE_VERSION: "" };

  // Act
  const build = () => buildLanding(context, env);

  // Assert
  assert.throws(build);
});

function pngSize(file) {
  const png = readFileSync(file);
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

await test("a build without a site URL uses the production domain, and its screenshots exist and match their PNG dimensions", (context) => {
  // Arrange
  const env = { FACTORY_SITE_URL: "" };

  // Act
  const output = buildLanding(context, env);

  // Assert
  const html = readFileSync(join(output, "index.html"), "utf8");
  assert.ok(html.includes('<link rel="canonical" href="https://agenteasel.app/"'));
  const screens = [
    ...html.matchAll(/<img\s+src="\.\/(screens\/[\w-]+\.png)"\s+width="(\d+)"\s+height="(\d+)"/g),
  ];
  assert.deepEqual(
    screens.map(([, file]) => file),
    ["new-run", "flow-editor", "run", "decision", "agents", "phone"].map(
      (name) => `screens/${name}.png`,
    ),
  );
  assert.deepEqual(
    screens.map(([, , width, height]) => [Number(width), Number(height)]),
    screens.map(([, file]) => pngSize(join(output, file))),
  );
});

await test("features of the beta channel carry a Beta tag until Release 1.2.0 brings them", (context) => {
  // Arrange
  const tagsIn = (version) => {
    const output = buildLanding(context, { FACTORY_RELEASE_VERSION: version });
    return readFileSync(join(output, "index.html"), "utf8").match(/>\s*Beta\s*</g)?.length ?? 0;
  };

  // Act
  const tags = { stable: tagsIn("1.1.0"), next: tagsIn("1.2.0"), later: tagsIn("1.10.0") };

  // Assert
  assert.deepEqual(tags, { stable: 4, next: 0, later: 0 });
});

await test("the published site carries the exact desktop association and a private, non-redirecting handoff page", (context) => {
  // Arrange
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  // Act
  const output = buildLanding(context, { FACTORY_SITE_URL: "" });
  const association = JSON.parse(
    readFileSync(join(output, ".well-known/apple-app-site-association"), "utf8"),
  );
  const handoff = readFileSync(join(output, "open"), "utf8");
  const entitlements = readFileSync(
    new URL("../../desktop/resources/entitlements.mac.plist", import.meta.url),
    "utf8",
  );
  // Assert
  assert.deepEqual(association, {
    applinks: {
      details: [
        {
          appIDs: ["F83XY5TCSS.app.agenteasel.desktop"],
          components: [{ "/": "/open" }],
        },
      ],
    },
  });
  assert.ok(entitlements.includes("<key>com.apple.developer.associated-domains</key>"));
  assert.ok(entitlements.includes("<string>applinks:agenteasel.app</string>"));
  assert.ok(handoff.includes("AgentEasel"));
  assert.ok(handoff.includes('name="referrer" content="no-referrer"'));
  assert.ok(!/<script\b|http-equiv=["']refresh/i.test(handoff));
  assert.ok(!handoff.includes("agenteasel://"));
  assert.deepEqual(
    config.headers.find((header) => header.source === "/.well-known/apple-app-site-association")
      .headers,
    [{ key: "Content-Type", value: "application/json" }],
  );
  assert.ok(
    config.headers.some(
      (header) =>
        header.source === "/open" &&
        header.headers.some(
          (value) => value.key === "Content-Type" && value.value.startsWith("text/html"),
        ),
    ),
  );
});
