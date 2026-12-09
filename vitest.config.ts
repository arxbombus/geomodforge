import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    projects: [
      {
        extends: true,
        test: {
          name: "source",
          include: [
            "packages/*/tests/**/*.test.ts",
            "scripts/checks/check-architecture.test.ts",
            "scripts/release/real-image.test.ts",
            "scripts/release/installer-vector.test.ts",
            "scripts/release/sequencer.test.ts",
            "scripts/qualification/select-specimen.test.ts",
            "scripts/qualification/qualify-mac.test.ts",
            "scripts/check-preflight.test.ts",
          ],
          exclude: [...configDefaults.exclude, "packages/*/tests/package-contract/**"],
        },
      },
      {
        extends: true,
        test: {
          name: "package",
          include: ["packages/*/tests/package-contract/**/*.test.ts"],
        },
      },
    ],
  },
});
