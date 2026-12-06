import { defineConfig } from "tsdown";

export default defineConfig({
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
});
