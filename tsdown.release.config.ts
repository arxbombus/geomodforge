import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "packages/release/src/index.ts" },
  outDir: "packages/release/dist",
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  outExtensions: () => ({ js: ".js" }),
  tsconfig: "packages/release/tsconfig.json",
  deps: { neverBundle: ["@geomodforge/contracts"] },
  dts: false,
});
