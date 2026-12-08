import { defineConfig } from "tsdown";

export default defineConfig([
  ...["sdk", "contracts"].map((name) => ({
    name,
    entry: { index: `packages/${name}/src/index.ts` },
    outDir: `packages/${name}/dist`,
    format: ["esm" as const],
    platform: "neutral" as const,
    target: "es2023",
    clean: true,
    sourcemap: true,
    outExtensions: () => ({ js: ".js" }),
    tsconfig: `packages/${name}/tsconfig.json`,
    inputOptions: {
      resolve: {
        extensionAlias: { ".js": [".ts", ".js"] },
      },
    },
    dts: false,
  })),
  {
    name: "cli",
    entry: { geomodforge: "packages/cli/src/geomodforge.ts" },
    outDir: "packages/cli/dist",
    format: ["esm"],
    platform: "node",
    target: "node24",
    clean: true,
    sourcemap: true,
    outExtensions: () => ({ js: ".js" }),
    tsconfig: "packages/cli/tsconfig.json",
    external: [/^@geomodforge\//, /^gunshi(\/|$)/, /^ansis(\/|$)/],
    dts: false,
  },
]);
