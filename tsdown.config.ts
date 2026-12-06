import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: { index: "packages/sdk/src/index.ts" },
    outDir: "packages/sdk/dist",
    format: ["esm"],
    platform: "neutral",
    target: "es2023",
    clean: true,
    sourcemap: true,
    outExtensions: () => ({ js: ".js" }),
    tsconfig: "packages/sdk/tsconfig.json",
    inputOptions: {
      resolve: {
        extensionAlias: { ".js": [".ts", ".js"] },
      },
    },
    dts: false,
  },
  {
    entry: { geomodkit: "packages/cli/src/geomodkit.ts" },
    outDir: "packages/cli/dist",
    format: ["esm"],
    platform: "node",
    target: "node24",
    clean: true,
    sourcemap: true,
    outExtensions: () => ({ js: ".js" }),
    tsconfig: "packages/cli/tsconfig.json",
    external: [/^gunshi(\/|$)/, /^ansis(\/|$)/],
    dts: false,
  },
]);
