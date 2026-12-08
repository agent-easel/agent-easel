import "vite-plus/test/config";
import { fileURLToPath } from "node:url";
import { defaultServerConditions, defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    {
      name: "nitro-test-bindings",
      enforce: "pre",
      transform(source, id) {
        if (!id.endsWith(".nitro.ts")) return null;
        return source.replace(
          /export \* from (['"])#nitro\/(\w+)\1;?/g,
          'import bindings$2 from "#nitro/$2"; const bound$2 = bindings$2.$2; export { bound$2 as $2 };',
        );
      },
    },
  ],
  ssr: { resolve: { conditions: ["factory-source", ...defaultServerConditions] } },
  test: {
    include: ["test/*.test.{ts,tsx}"],
    fsModuleCachePath: fileURLToPath(new URL("./node_modules/.vitest-cache", import.meta.url)),
    server: { deps: { inline: ["nitro-ui-testing-library", /^nitro-ui-/] } },
  },
});
