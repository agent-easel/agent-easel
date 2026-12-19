import assert from "node:assert/strict";
import { test } from "node:test";
import { ipaProblems } from "./ios-device-ipa.mjs";

const team = "ABCDE12345";
const expected = { version: "1.4.0", buildNumber: 42, now: new Date("2026-12-19T00:00:00Z") };

function facts(overrides = {}) {
  const base = {
    apps: ["NitroUI.app"],
    info: {
      CFBundleIdentifier: "app.agenteasel.mobile",
      CFBundleShortVersionString: "1.4.0",
      CFBundleVersion: "42",
      CFBundleExecutable: "NitroUI",
      DTPlatformName: "iphoneos",
      CFBundleIcons: {
        CFBundlePrimaryIcon: { CFBundleIconName: "AppIcon", CFBundleIconFiles: ["AppIcon60x60"] },
      },
    },
    icons: [{ name: "AppIcon60x60@2x.png", width: 120, height: 120 }],
    sizes: { NitroUI: 1000, "main.hbc": 500, "Assets.car": 300, "embedded.mobileprovision": 100 },
    archs: ["arm64"],
    signature: {
      valid: true,
      leafCertificate: "Y2VydA==",
      authorities: [`Apple Distribution: Example (${team})`, "Apple Worldwide Developer Relations"],
      teamIdentifier: team,
    },
    entitlements: {
      "keychain-access-groups": [`${team}.app.agenteasel.mobile`],
      "application-identifier": `${team}.app.agenteasel.mobile`,
      "com.apple.developer.team-identifier": team,
      "beta-reports-active": true,
      "get-task-allow": false,
    },
    profile: {
      TeamIdentifier: [team],
      DeveloperCertificates: ["b2xk", "Y2VydA=="],
      ExpirationDate: "2027-06-01T00:00:00Z",
      Entitlements: {
        "keychain-access-groups": [`${team}.*`],
        "com.apple.developer.team-identifier": team,
        "application-identifier": `${team}.app.agenteasel.mobile`,
        "beta-reports-active": true,
        "get-task-allow": false,
      },
    },
  };
  return structuredClone({ ...base, ...overrides });
}

function edit(change) {
  const value = facts();
  change(value);
  return value;
}

await test("an App Store signed device build with bundled runtime and icon passes", () => {
  // Act
  const problems = ipaProblems(facts(), expected);

  // Assert
  assert.deepEqual(problems, []);
});

for (const { label, value, pattern } of [
  { label: "no app bundle", value: facts({ apps: [] }), pattern: /exactly one app/ },
  {
    label: "two app bundles",
    value: facts({ apps: ["NitroUI.app", "Other.app"] }),
    pattern: /exactly one app/,
  },
  {
    label: "another bundle identifier",
    value: edit((v) => (v.info.CFBundleIdentifier = "app.example")),
    pattern: /bundle identifier/,
  },
  {
    label: "another version",
    value: edit((v) => (v.info.CFBundleShortVersionString = "1.3.0")),
    pattern: /version 1\.3\.0/,
  },
  {
    label: "another build number",
    value: edit((v) => (v.info.CFBundleVersion = "41")),
    pattern: /build number 41/,
  },
  {
    label: "a simulator build",
    value: edit((v) => (v.info.DTPlatformName = "iphonesimulator")),
    pattern: /iphoneos/,
  },
  {
    label: "a simulator slice",
    value: facts({ archs: ["arm64", "x86_64"] }),
    pattern: /arm64 only/,
  },
  {
    label: "no bundled JavaScript runtime",
    value: edit((v) => delete v.sizes["main.hbc"]),
    pattern: /main\.hbc/,
  },
  {
    label: "no compiled asset catalog",
    value: edit((v) => (v.sizes["Assets.car"] = 0)),
    pattern: /Assets\.car/,
  },
  {
    label: "no app icon",
    value: edit((v) => delete v.info.CFBundleIcons),
    pattern: /AppIcon/,
  },
  {
    label: "a replacement distribution signer absent from the same team's profile",
    value: edit((v) => (v.signature.leafCertificate = "bmV3")),
    pattern: /certificate.*profile/,
  },
  {
    label: "no authorized certificates",
    value: edit((v) => delete v.profile.DeveloperCertificates),
    pattern: /certificate.*profile/,
  },
  {
    label: "a signed capability absent from the profile",
    value: edit((v) => (v.entitlements["aps-environment"] = "production")),
    pattern: /aps-environment/,
  },
  {
    label: "a different push environment from the profile",
    value: edit((v) => {
      v.entitlements["aps-environment"] = "development";
      v.profile.Entitlements["aps-environment"] = "production";
    }),
    pattern: /aps-environment/,
  },
  {
    label: "one keychain group outside the profile grant",
    value: edit((v) => {
      v.entitlements["keychain-access-groups"] = [`${team}.app`, "OTHER.app"];
      v.profile.Entitlements["keychain-access-groups"] = [`${team}.*`];
    }),
    pattern: /keychain-access-groups/,
  },
  {
    label: "an AppIcon declaration but only unrelated assets in the export",
    value: facts({ icons: [] }),
    pattern: /AppIcon/,
  },
  {
    label: "an icon file not referenced by the primary icon",
    value: edit((v) => (v.info.CFBundleIcons.CFBundlePrimaryIcon.CFBundleIconFiles = ["Other"])),
    pattern: /AppIcon/,
  },
  {
    label: "an undersized exported icon",
    value: edit((v) => (v.icons[0].width = 1)),
    pattern: /AppIcon/,
  },
  {
    label: "an invalid signature",
    value: edit((v) => (v.signature.valid = false)),
    pattern: /signature/,
  },
  {
    label: "a development signature",
    value: edit((v) => (v.signature.authorities[0] = `Apple Development: Example (${team})`)),
    pattern: /Apple Distribution/,
  },
  {
    label: "an ad hoc signature",
    value: edit((v) => (v.signature.authorities = [])),
    pattern: /Apple Distribution/,
  },
  {
    label: "a debuggable build",
    value: edit((v) => (v.entitlements["get-task-allow"] = true)),
    pattern: /get-task-allow/,
  },
  {
    label: "no TestFlight entitlement",
    value: edit((v) => delete v.entitlements["beta-reports-active"]),
    pattern: /beta-reports-active/,
  },
  {
    label: "an application identifier of another team",
    value: edit(
      (v) => (v.entitlements["application-identifier"] = "ZZZZZ99999.app.agenteasel.mobile"),
    ),
    pattern: /application-identifier/,
  },
  {
    label: "a profile of another team",
    value: edit((v) => (v.profile.TeamIdentifier = ["ZZZZZ99999"])),
    pattern: /profile team/,
  },
  {
    label: "an ad hoc profile with devices",
    value: edit((v) => (v.profile.ProvisionedDevices = ["00008110-000000000000001E"])),
    pattern: /App Store profile/,
  },
  {
    label: "an enterprise profile",
    value: edit((v) => (v.profile.ProvisionsAllDevices = true)),
    pattern: /App Store profile/,
  },
  {
    label: "an expired profile",
    value: edit((v) => (v.profile.ExpirationDate = "2026-01-01T00:00:00Z")),
    pattern: /expired/,
  },
]) {
  await test(`the device IPA is refused with ${label}`, () => {
    // Act
    const problems = ipaProblems(value, expected);

    // Assert
    assert.ok(
      problems.some((problem) => pattern.test(problem)),
      problems.join("\n") || "no problems",
    );
  });
}
