import { execFileSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext, Script } from "node:vm";
import * as authoring from "@geomodforge/authoring";
import {
  decodeCompiledDescriptor,
  qualificationFixture,
  rendererLinkage,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";

const fixture = fileURLToPath(new URL("../../fixtures/qualification/", import.meta.url));
const sdk = fileURLToPath(new URL("../../../sdk/", import.meta.url));
const runtimeDirectory = fileURLToPath(new URL("../../../runtime/dist/", import.meta.url));
const tsxEntry = "src/qualification-panel.tsx";
const cssEntry = "src/qualification-panel.css";
const require = createRequire(import.meta.url);
const expectedFiles = [
  "geomodforge/package.json",
  "geomodforge/ui.js",
  "locales/en.json",
  "mod.json",
  "worker.js",
];
const expectedKeys = [
  "@solidjs/web:className",
  "@solidjs/web:createComponent",
  "@solidjs/web:delegateEvents",
  "@solidjs/web:effect",
  "@solidjs/web:insert",
  "@solidjs/web:readShallow",
  "@solidjs/web:spread",
  "@solidjs/web:template",
  "solid-js:For",
  "solid-js:createSignal",
  "solid-js:onCleanup",
];
const readJson = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const files = async (path: string) =>
  (await readdir(path, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath.slice(path.length), entry.name).replace(/^\//, ""))
    .sort();

async function withProject(run: (scratch: string, projectDirectory: string) => Promise<void>) {
  const scratch = await mkdtemp(join(tmpdir(), "geomodforge-authoring-"));
  try {
    const root = join(scratch, "project");
    await cp(fixture, root, { recursive: true });
    for (const [name, packagePath] of Object.entries({
      sdk,
      contracts: join(sdk, "../contracts"),
    })) {
      const target = join(root, "node_modules/@geomodforge", name);
      await mkdir(target, { recursive: true });
      await cp(join(packagePath, "package.json"), join(target, "package.json"));
      await cp(join(packagePath, "dist"), join(target, "dist"), { recursive: true });
    }
    for (const name of ["solid-js", "@solidjs/web"]) {
      const installed = await realpath(join(sdk, "node_modules", name));
      expect((await readJson(join(installed, "package.json"))).version).toBe("2.0.4");
      await mkdir(dirname(join(root, "node_modules", name)), { recursive: true });
      await symlink(installed, join(root, "node_modules", name), "dir");
    }
    const compiler = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");
    const listed = execFileSync(
      process.execPath,
      [compiler, "--project", "tsconfig.json", "--listFiles"],
      {
        cwd: root,
        encoding: "utf8",
      },
    )
      .trim()
      .split(/\r?\n/)
      .map((path) => resolve(root, path));
    for (const member of [
      "geomodforge.config.ts",
      tsxEntry,
      "node_modules/@geomodforge/sdk/dist/index.d.ts",
    ])
      expect(listed).toContain(await realpath(join(root, member)));
    expect(
      listed.some((path) => path.includes("/@solidjs/web/") && /jsx.*\.d\.ts$/.test(path)),
    ).toBe(true);
    await run(scratch, root);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

test("AC1 builds the named external page and refuses missing imports and a missing page export", async () => {
  expect(Object.keys(authoring)).toEqual(["buildMod"]);
  await withProject(async (scratch, projectDirectory) => {
    const request = { projectDirectory, tsxEntry, runtimeDirectory };
    for (const withCss of [true, false]) {
      const destination = join(scratch, withCss ? "with-css" : "without-css");
      expect(
        await authoring.buildMod({ ...request, destination, ...(withCss ? { cssEntry } : {}) }),
      ).toMatchObject({ kind: "ok" });
      expect(await files(destination)).toEqual(
        [...expectedFiles, ...(withCss ? ["geomodforge/styles.css"] : [])].sort(),
      );
      const script = await readFile(join(destination, "geomodforge/ui.js"), "utf8");
      expect(
        [...script.matchAll(/"((?:@solidjs\/web|solid-js):[^"]+)"/g)]
          .map((match) => match[1])
          .sort(),
      ).toEqual(expectedKeys);
      expect(script).not.toMatch(/\b(?:import|export)\s*\(/);
      expect(() => new Script(script)).not.toThrow();
      const currentScript = {};
      let brokerCalls = 0;
      runInNewContext(script, {
        document: { currentScript },
        [rendererLinkage.broker](element: object, factory: unknown) {
          expect(element).toBe(currentScript);
          expect(factory).toBeTypeOf("function");
          brokerCalls++;
        },
      });
      expect(brokerCalls).toBe(1);
      const descriptor = await readJson(join(destination, "geomodforge/package.json"));
      expect(descriptor.roles.map(({ role }: { role: string }) => role)).toEqual(
        withCss ? ["renderer-entry", "renderer-style"] : ["renderer-entry"],
      );
      if (withCss) {
        const css = await readFile(join(destination, "geomodforge/styles.css"));
        expect(css).toEqual(await readFile(join(fixture, cssEntry)));
        expect(css.toString()).toMatch(/\.qualification-panel\s*\{\s*color: rgb\(11, 44, 77\)/);
      }
    }
    const mutated = join(scratch, "mutated");
    await cp(join(runtimeDirectory, "linkage"), join(mutated, "linkage"), { recursive: true });
    const linkagePath = join(mutated, "linkage/v1/renderer-linkage.json");
    const linkage = await readJson(linkagePath);
    linkage.imports = linkage.imports.filter(
      ({ hostKey }: { hostKey: string }) => hostKey !== "solid-js:createSignal",
    );
    await writeFile(linkagePath, JSON.stringify(linkage));
    const destination = join(scratch, "failed");
    expect(
      await authoring.buildMod({ ...request, runtimeDirectory: mutated, destination }),
    ).toMatchObject({
      kind: "failed",
      diagnostic: {
        code: "authoring/compile",
        message: expect.stringContaining("solid-js:createSignal"),
      },
    });
    await expect(readdir(destination)).rejects.toHaveProperty("code", "ENOENT");

    await writeFile(join(projectDirectory, tsxEntry), "export const unrelated = 1;");
    expect(await authoring.buildMod({ ...request, destination })).toMatchObject({
      kind: "failed",
      diagnostic: { code: "authoring/compile", message: expect.stringContaining("page") },
    });
    await expect(readdir(destination)).rejects.toHaveProperty("code", "ENOENT");
  });
});

test("AC2 emits the complete native package and preserves the issued worker bytes", async () => {
  await withProject(async (scratch, projectDirectory) => {
    const destination = join(scratch, "mod");
    const request = { destination, runtimeDirectory, projectDirectory, tsxEntry, cssEntry };
    expect(await authoring.buildMod(request)).toMatchObject({ kind: "ok" });
    expect(await files(destination)).toEqual([...expectedFiles, "geomodforge/styles.css"].sort());
    const native = await readJson(join(destination, "mod.json"));
    expect(native).toEqual({
      id: qualificationFixture.primary,
      name: "Qualification Panel",
      version: "1.0.0",
      contentApi: 3,
      tier: "code",
      requires: [],
      script: "worker.js",
      locales: { en: "locales/en.json" },
      data: { "geomodforge-package": "geomodforge/package.json" },
    });
    expect(native.id).toMatch(/^[a-z0-9][a-z0-9-]{2,47}$/);
    expect(await readJson(join(destination, native.locales.en))).toEqual({});
    const descriptor = await readJson(join(destination, native.data["geomodforge-package"]));
    const candidate = join(runtimeDirectory, "linkage/v1");
    expect(decodeCompiledDescriptor(descriptor)).toMatchObject({ kind: "ok", value: descriptor });
    expect(descriptor).toEqual({
      formatVersion: 1,
      sdkRange: "^0.1.0",
      runtimeRange: (await readJson(join(candidate, "renderer-linkage.json"))).runtimeRange,
      requiredCapabilities: [],
      optionalCapabilities: ["treasury"],
      roles: [
        { role: "renderer-entry", path: "geomodforge/ui.js" },
        { role: "renderer-style", path: "geomodforge/styles.css" },
      ],
    });
    const worker = await readFile(join(destination, native.script));
    expect(worker).toEqual(await readFile(join(candidate, "worker.js")));
    expect(await authoring.buildMod(request)).toMatchObject({
      kind: "failed",
      diagnostic: { code: "authoring/package" },
    });
    expect(await readFile(join(destination, native.script))).toEqual(worker);
  });
});
