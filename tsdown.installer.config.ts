import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "packages/installer/src/index.ts" },
  outDir: "packages/installer/dist",
  format: ["esm"],
  platform: "node",
  target: "node24",
  sourcemap: true,
  outExtensions: () => ({ js: ".js" }),
  tsconfig: "packages/installer/tsconfig.json",
  external: [/^@geomodforge\//],
  dts: false,
});
