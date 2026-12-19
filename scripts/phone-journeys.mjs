import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";

const groups = {
  ios: [
    ["run-detail", "run-attention"],
    ["inbox", "library", "connect"],
    ["connection", "offline"],
    ["pairing", "run-start"],
  ],
  android: [
    ["inbox", "run-detail", "pairing", "connect"],
    ["run-start", "connection", "offline", "library", "run-attention"],
  ],
};

export function phoneShards(platform, files = globSync("tests/mobile-*.e2e.ts")) {
  const remaining = new Set(files);
  const shards = groups[platform].map((names) =>
    names.map((name) => {
      const file = `tests/mobile-${name}.e2e.ts`;
      if (!remaining.delete(file))
        throw new Error(`Missing or duplicate ${platform} journey: ${file}`);
      return file;
    }),
  );
  for (const file of [...remaining].sort((a, b) => a.localeCompare(b, "en"))) {
    shards.reduce((a, b) => (a.length <= b.length ? a : b)).push(file);
  }
  return shards;
}

if (import.meta.main) {
  const [platform, number, ...options] = process.argv.slice(2);
  const files = phoneShards(platform)[Number(number) - 1];
  if (!files?.length) throw new Error(`No journeys for ${platform} shard ${number}`);
  const result = spawnSync(
    "pnpm",
    ["exec", "e2e", "run", "--target", platform, ...files, ...options],
    {
      stdio: "inherit",
      env: { ...process.env, NODE_OPTIONS: "--conditions=factory-source" },
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
