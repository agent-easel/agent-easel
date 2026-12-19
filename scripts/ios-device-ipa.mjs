import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DispatchError, runAsEntry } from "./mobile-release-candidate.mjs";
import { BUNDLE_ID } from "./testflight-history.mjs";

const BUNDLED_FILES = ["main.hbc", "Assets.car", "embedded.mobileprovision"];

function bundleProblems({ apps, info, sizes, archs }, { version, buildNumber }) {
  const problems = [];
  if (apps.length !== 1) problems.push("The IPA must hold exactly one app under Payload.");
  if (info.CFBundleIdentifier !== BUNDLE_ID) {
    problems.push(`The bundle identifier is ${info.CFBundleIdentifier}, not ${BUNDLE_ID}.`);
  }
  if (info.CFBundleShortVersionString !== version) {
    problems.push(`The IPA has version ${info.CFBundleShortVersionString}, not ${version}.`);
  }
  if (info.CFBundleVersion !== String(buildNumber)) {
    problems.push(`The IPA has build number ${info.CFBundleVersion}, not ${buildNumber}.`);
  }
  if (info.DTPlatformName !== "iphoneos") problems.push("The IPA is not built for iphoneos.");
  if (!(sizes[info.CFBundleExecutable] > 0)) problems.push("The app executable is missing.");
  if (archs.length !== 1 || archs[0] !== "arm64") {
    problems.push(`The executable must contain arm64 only, not ${archs.join(", ") || "nothing"}.`);
  }
  for (const file of BUNDLED_FILES) {
    if (!(sizes[file] > 0)) problems.push(`The app bundle has no ${file}.`);
  }
  if (info.CFBundleIcons?.CFBundlePrimaryIcon?.CFBundleIconName !== "AppIcon") {
    problems.push("The app does not declare its AppIcon.");
  }
  return problems;
}

function grantProblems(label, granted, appId) {
  const problems = [];
  if (granted["application-identifier"] !== appId) {
    problems.push(`The ${label} application-identifier is not ${appId}.`);
  }
  if (granted["get-task-allow"] === true) problems.push(`The ${label} allows get-task-allow.`);
  if (granted["beta-reports-active"] !== true) {
    problems.push(`The ${label} lacks beta-reports-active for TestFlight.`);
  }
  return problems;
}

function profileProblems(profile, team, now) {
  const problems = [];
  if (profile.TeamIdentifier?.length !== 1 || profile.TeamIdentifier[0] !== team) {
    problems.push("The provisioning profile team does not match the signature.");
  }
  if (profile.ProvisionedDevices !== undefined || profile.ProvisionsAllDevices !== undefined) {
    problems.push("The provisioning profile is not an App Store profile.");
  }
  if (!(Date.parse(profile.ExpirationDate) > now.getTime())) {
    problems.push("The provisioning profile has expired.");
  }
  return problems;
}

function signingProblems({ signature, entitlements, profile }, { now }) {
  const team = signature.teamIdentifier;
  const appId = `${team}.${BUNDLE_ID}`;
  const problems = [];
  if (!signature.valid) problems.push("The code signature does not verify.");
  if (!/^Apple Distribution: .+\([A-Z0-9]{10}\)$/.test(signature.authorities[0] ?? "")) {
    problems.push("The app is not signed with an Apple Distribution certificate.");
  }
  if (entitlements["com.apple.developer.team-identifier"] !== team) {
    problems.push("The signature team identifier does not match its certificate.");
  }
  return [
    ...problems,
    ...grantProblems("signature", entitlements, appId),
    ...grantProblems("profile", profile.Entitlements ?? {}, appId),
    ...profileProblems(profile, team, now),
  ];
}

export function ipaProblems(facts, expected) {
  return [...bundleProblems(facts, expected), ...signingProblems(facts, expected)];
}

function run(command, args, input) {
  return execFileSync(command, args, {
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

const plistJson = (path) => JSON.parse(run("plutil", ["-convert", "json", "-o", "-", path]));
const plistTextJson = (xml) =>
  JSON.parse(run("plutil", ["-convert", "json", "-r", "-o", "-", "--", "-"], xml));

function profileFacts(xml) {
  const extract = (key, format) => {
    try {
      return run("plutil", ["-extract", key, format, "-o", "-", "--", "-"], xml);
    } catch {
      return undefined;
    }
  };
  const json = (key) => {
    const value = extract(key, "json");
    return value === undefined ? undefined : JSON.parse(value);
  };
  return {
    TeamIdentifier: json("TeamIdentifier"),
    Entitlements: json("Entitlements"),
    ExpirationDate: extract("ExpirationDate", "raw")?.trim(),
    ProvisionedDevices: json("ProvisionedDevices"),
    ProvisionsAllDevices: json("ProvisionsAllDevices"),
  };
}

function verifies(app) {
  try {
    run("codesign", ["--verify", "--deep", "--strict", app]);
    return true;
  } catch {
    return false;
  }
}

function codesignDetails(app) {
  const result = execFileSync("sh", ["-c", 'codesign -dvv "$1" 2>&1', "codesign", app], {
    encoding: "utf8",
  });
  return {
    authorities: [...result.matchAll(/^Authority=(.+)$/gm)].map((match) => match[1]),
    teamIdentifier: /^TeamIdentifier=(.+)$/m.exec(result)?.[1] ?? "",
  };
}

export function collectIpaFacts(ipa) {
  const dir = mkdtempSync(join(tmpdir(), "ios-device-ipa-"));
  try {
    run("ditto", ["-x", "-k", ipa, dir]);
    const payload = join(dir, "Payload");
    const apps = readdirSync(payload).filter((name) => name.endsWith(".app"));
    const app = join(payload, apps[0] ?? "missing.app");
    const info = plistJson(join(app, "Info.plist"));
    const sizes = Object.fromEntries(
      readdirSync(app).map((name) => [name, statSync(join(app, name)).size]),
    );
    const archs = run("lipo", ["-archs", join(app, info.CFBundleExecutable)])
      .trim()
      .split(/\s+/);
    const entitlements = plistTextJson(
      run("codesign", ["-d", "--entitlements", "-", "--xml", app]),
    );
    const profile = profileFacts(
      run("security", ["cms", "-D", "-i", join(app, "embedded.mobileprovision")]),
    );
    return {
      apps,
      info,
      sizes,
      archs,
      signature: { valid: verifies(app), ...codesignDetails(app) },
      entitlements,
      profile,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main([ipa]) {
  const env = process.env;
  const buildNumber = Number(env.EXPECTED_BUILD_NUMBER);
  if (!ipa || !env.EXPECTED_VERSION || !Number.isInteger(buildNumber) || buildNumber < 1) {
    throw new DispatchError([
      "Usage: EXPECTED_VERSION=X.Y.Z EXPECTED_BUILD_NUMBER=N ios-device-ipa.mjs <ipa>",
    ]);
  }
  const problems = ipaProblems(collectIpaFacts(ipa), {
    version: env.EXPECTED_VERSION,
    buildNumber,
    now: new Date(),
  });
  if (problems.length > 0) throw new DispatchError(problems);
  console.log(`Verified ${ipa} as ${BUNDLE_ID} ${env.EXPECTED_VERSION} (${buildNumber}).`);
}

await runAsEntry(import.meta.url, main);
