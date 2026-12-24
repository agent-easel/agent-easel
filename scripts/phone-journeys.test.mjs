import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { phoneShards } from "./phone-journeys.mjs";

const { jobs } = parse(
  readFileSync(new URL("../.github/workflows/phone-journeys.yml", import.meta.url), "utf8"),
);
const byName = (a, b) => a.localeCompare(b, "en");
const specs = globSync("tests/mobile-*.e2e.ts").sort(byName);

for (const platform of ["ios", "android"]) {
  const job = jobs[platform];
  const build = jobs[`${platform}-build`];
  const matrix = job.strategy.matrix.shard;
  const testStep = job.steps.find((step) => step.name?.startsWith("Check phone journeys"));

  await test(`the ${platform} matrix selects every phone file exactly once, including new ones`, () => {
    // Arrange
    const expanded = [...specs, "tests/mobile-new.e2e.ts"];

    // Act
    const shards = phoneShards(platform);
    const future = phoneShards(platform, expanded);

    // Assert
    assert.deepEqual(
      matrix,
      shards.map((_, i) => i + 1),
    );
    assert.ok(shards.every((shard) => shard.length > 0));
    assert.deepEqual(matrix.flatMap((id) => shards[id - 1]).sort(byName), specs);
    assert.deepEqual(matrix.flatMap((id) => future[id - 1]).sort(byName), expanded.sort(byName));
    assert.equal(job.strategy["fail-fast"], false);
    assert.ok(
      (testStep.run ?? testStep.with.script).includes(
        `node scripts/phone-journeys.mjs ${platform} \${{ matrix.shard }} --retries 0`,
      ),
    );
  });

  await test(`every ${platform} shard consumes one build by artifact ID and keeps its own evidence`, () => {
    // Act
    const upload = build.steps.find((step) => step.id === "upload");
    const download = job.steps.find((step) => step.uses?.startsWith("actions/download-artifact@"));
    const evidence = job.steps.find((step) => step.name === "Keep failure evidence");

    // Assert
    assert.equal(build.strategy, undefined);
    assert.equal(build.if, `inputs.${platform}`);
    assert.equal(job.needs, `${platform}-build`);
    assert.equal(upload.if, undefined);
    assert.equal(build.outputs["artifact-id"], "${{ steps.upload.outputs.artifact-id }}");
    assert.equal(
      download.with["artifact-ids"],
      `\${{ needs.${platform}-build.outputs.artifact-id }}`,
    );
    assert.equal(download.with.name, undefined);
    assert.equal(evidence.if, "failure() || cancelled()");
    assert.ok(evidence.with.name.endsWith(`-${platform}-\${{ matrix.shard }}`));
    assert.ok(evidence.with.name.includes("${{ github.run_attempt }}"));
  });
}

await test("the single gallery import belongs to the shard that runs New Run", () => {
  // Act
  const shard =
    phoneShards("ios").findIndex((files) => files.includes("tests/mobile-run-start.e2e.ts")) + 1;
  const prepare = jobs.ios.steps.find((step) => step.name === "Prepare the iOS automation runner");

  // Assert
  assert.ok(shard > 0);
  assert.equal(prepare.env.IMPORT_PHOTO, `\${{ matrix.shard == ${shard} }}`);
});

for (const { ios, android, iosResult, androidResult, passes } of [
  { ios: true, android: true, iosResult: "success", androidResult: "success", passes: true },
  { ios: false, android: false, iosResult: "skipped", androidResult: "skipped", passes: false },
  { ios: true, android: false, iosResult: "success", androidResult: "skipped", passes: true },
  { ios: false, android: true, iosResult: "skipped", androidResult: "success", passes: true },
  { ios: true, android: true, iosResult: "failure", androidResult: "success", passes: false },
  { ios: true, android: true, iosResult: "success", androidResult: "cancelled", passes: false },
  { ios: true, android: true, iosResult: "success", androidResult: "skipped", passes: false },
]) {
  await test(`iOS ${ios} (${iosResult}), Android ${android} (${androidResult}) require complete results`, () => {
    // Arrange
    const step = jobs.result.steps[0];

    // Act
    const result = spawnSync("bash", ["-e", "-c", step.run], {
      env: {
        IOS: String(ios),
        ANDROID: String(android),
        IOS_RESULT: iosResult,
        ANDROID_RESULT: androidResult,
      },
    });

    // Assert
    assert.equal(result.status, Number(!passes));
  });
}

for (const name of [
  "phone-e2e.yml",
  "phone-journeys.yml",
  "run-ui-journeys.yml",
  "ui-journeys.yml",
]) {
  await test(`${name} runs pull request code without repository secrets`, () => {
    // Arrange
    const url = new URL(`../.github/workflows/${name}`, import.meta.url);

    // Act
    const text = readFileSync(url, "utf8");

    // Assert
    assert.doesNotMatch(text, /secrets\.|secrets:\s*inherit/);
  });
}
