import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "packages/asar-source/src/index.ts" },
  outDir: "packages/asar-source/dist",
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  outExtensions: () => ({ js: ".js" }),
  tsconfig: "packages/asar-source/tsconfig.json",
  dts: false,
});
