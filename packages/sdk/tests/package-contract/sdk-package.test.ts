import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as sdk from "@geomodforge/sdk";
import { expect, test } from "vitest";
import metadata from "../../package.json" with { type: "json" };

const { version } = metadata;
const sdkDirectory = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);

function contains(directory: string, path: string): boolean {
  const child = relative(directory, path);
  return child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}

test("the compiled SDK package exports the manifest version", () => {
  expect(sdk.sdkVersion).toBe(version);
  expect(sdk.sdkVersion).toMatch(/^0\.1\.\d+$/);
});

test("the compiled SDK exposes exactly the author values and preserves declaration identity", () => {
  expect(Object.keys(sdk).sort()).toEqual([
    "capabilityId",
    "defineMod",
    "definePage",
    "sdkVersion",
  ]);
  const mod = {
    id: "example.treasury",
    name: "Treasury",
    version: "1.0.0",
    sdkRange: "^0.1.0",
    capabilities: { required: [], optional: ["treasury"] as const },
  };
  const page = {
    title: "Treasury",
    component() {
      throw new Error("Page component ran before mount");
    },
  };

  expect(sdk.defineMod(mod)).toBe(mod);
  expect(sdk.definePage(page)).toBe(page);
});

test("the published declarations compile in an external strict TSX project", () => {
  const root = mkdtempSync(join(tmpdir(), "geomodforge-sdk-consumer-"));
  try {
    const fixture = join(sdkDirectory, "fixtures/strict-consumer");
    mkdirSync(join(root, "src"));
    for (const entry of ["tsconfig.json", "geomodforge.config.ts", "src/page.tsx"]) {
      cpSync(join(fixture, entry), join(root, entry));
    }

    const stagedSdk = join(root, "node_modules", metadata.name);
    mkdirSync(stagedSdk, { recursive: true });
    cpSync(join(sdkDirectory, "package.json"), join(stagedSdk, "package.json"));
    cpSync(join(sdkDirectory, "dist"), join(stagedSdk, "dist"), { recursive: true });

    expect(metadata.dependencies).toEqual({ "@solidjs/web": "2.0.4", "solid-js": "2.0.4" });
    for (const [name, pin] of Object.entries(metadata.dependencies)) {
      const installed = realpathSync(join(sdkDirectory, "node_modules", name));
      const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
      expect(manifest.version).toBe(pin);

      const link = join(stagedSdk, "node_modules", name);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(installed, link, "dir");

      if (name === "@solidjs/web") {
        const jsxLink = join(root, "node_modules", name);
        mkdirSync(dirname(jsxLink), { recursive: true });
        symlinkSync(installed, jsxLink, "dir");
      }
    }

    const compiler = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");
    const listed = execFileSync(
      process.execPath,
      [compiler, "--project", "tsconfig.json", "--listFiles"],
      { cwd: root, encoding: "utf8" },
    );
    const files = listed
      .trim()
      .split(/\r?\n/)
      .map((path) => realpathSync(resolve(root, path)));
    for (const entry of [
      "geomodforge.config.ts",
      "src/page.tsx",
      "node_modules/@geomodforge/sdk/dist/index.d.ts",
    ]) {
      expect(files).toContain(realpathSync(join(root, entry)));
    }
    const web = realpathSync(join(sdkDirectory, "node_modules/@solidjs/web"));
    expect(files.some((path) => contains(web, path) && path.endsWith(".d.ts"))).toBe(true);

    const packages = dirname(sdkDirectory);
    const sources = readdirSync(packages)
      .map((name) => join(packages, name, "src"))
      .filter((path) => existsSync(path))
      .map((path) => realpathSync(path));
    expect(files.filter((path) => sources.some((source) => contains(source, path)))).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
    expect(existsSync(root)).toBe(false);
  }
});
