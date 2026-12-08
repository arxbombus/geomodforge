import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "packages/authoring/src/index.ts" },
  outDir: "packages/authoring/dist",
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  outExtensions: () => ({ js: ".js" }),
  tsconfig: "packages/authoring/tsconfig.json",
  deps: {
    neverBundle: ["@geomodforge/contracts", "@geomodforge/sdk", "@solidjs/vite-plugin", "vite"],
  },
  dts: false,
});
