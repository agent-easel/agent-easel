import "vite-plus/test/config";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultServerConditions, defineConfig } from "vite-plus";

const nodeConditionsWithoutBundlerModule = defaultServerConditions.filter(
  (condition) => condition !== "module",
);

const memoryDisk = "/Volumes/agenteasel-tmp/t";

export default defineConfig({
  run: {
    tasks: {
      typecheck: {
        command: "true",
        dependsOn: ["typecheck:src", "typecheck:test"],
        cache: false,
      },
      build: {
        command: "tsc -p tsconfig.build.json && node ../../scripts/copy-migrations.mjs",
        dependsOn: [{ task: "build", from: "dependencies" }],
        cache: false,
      },
    },
  },
  // Tests run the shared packages from source, so a result reflects the working tree.
  ssr: { resolve: { conditions: ["factory-source", ...nodeConditionsWithoutBundlerModule] } },
  test: {
    environment: "node",
    env: existsSync(memoryDisk) ? { TMPDIR: memoryDisk } : {},
    include: ["test/*.test.ts"],
    setupFiles: ["test/support/skip-disk-flushes.ts"],
    // Parallel workspace runners must not clear or write each other's module cache.
    fsModuleCachePath: fileURLToPath(new URL("./node_modules/.vitest-cache", import.meta.url)),
    pool: "forks",
    isolate: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 30_000 } },
    restoreMocks: true,
  },
});
