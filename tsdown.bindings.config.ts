import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "packages/bindings/src/index.ts" },
  outDir: "packages/bindings/dist",
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  outExtensions: () => ({ js: ".js" }),
  tsconfig: "packages/bindings/tsconfig.json",
  deps: { neverBundle: ["@electron/asar", "@geoplanetical-modkit/asar-source"] },
  dts: false,
});
