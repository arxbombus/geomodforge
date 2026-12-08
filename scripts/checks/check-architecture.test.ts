import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { type edge, evaluateGraph } from "./architecture-graph.ts";
import { identifyOwner } from "./architecture-owners.ts";
import { scanArchitecture } from "./check-architecture.ts";

function witness(path: string, targetPath: string, flags: Partial<edge> = {}): edge {
  const source = identifyOwner(path);
  const target = identifyOwner(targetPath);
  if (!source || !target) throw new Error(`Unowned fixture: ${path} → ${targetPath}`);
  return {
    path,
    targetPath,
    spelling: targetPath,
    line: 2,
    typeOnly: true,
    source,
    target,
    ...flags,
  };
}

test("runtime linkage is private to the build script and page generation fixture", () => {
  const linkage = "packages/runtime/build/linkage/linkage.ts";
  expect(evaluateGraph([witness("scripts/build-runtime.ts", linkage)], new Map())).toEqual([]);
  expect(
    evaluateGraph([witness("packages/runtime/tests/page-generation.test.ts", linkage)], new Map()),
  ).toEqual([]);
  expect(
    evaluateGraph([witness("packages/runtime/src/main/entry.ts", linkage)], new Map()),
  ).toMatchObject([{ rule: "foreign-private" }]);
});

test("AC3: legal groups and canonical public roots", () => {
  expect(
    evaluateGraph(
      [
        witness("packages/sdk/src/index.ts", "packages/sdk/src/ui.ts"),
        witness("packages/sdk/src/ui.tsx", "packages/sdk/src/project.ts"),
        witness("packages/sdk/src/index.ts", "packages/sdk/src/gameplay.ts"),
        witness("packages/sdk/src/ui.ts", "packages/sdk/src/gameplay.ts"),
        witness("packages/authoring/src/project/read.ts", "packages/contracts/src/index.ts", {
          canonical: true,
          spelling: "@geomodforge/contracts",
        }),
        witness("packages/runtime/src/preload/entry.ts", "packages/runtime/src/shared/value.ts"),
        witness("packages/sdk/tests/local.test.ts", "packages/sdk/src/index.ts", {
          canonical: true,
        }),
        witness("packages/sdk/tests/local.test.ts", "packages/sdk/package.json"),
      ],
      new Map([["authoring", { dependencies: { "@geomodforge/contracts": "workspace:*" } }]]),
    ),
  ).toEqual([]);
});

test("AC3: forbidden layer, group, realm and foreign private edges", () => {
  for (const [path, target, rule] of [
    ["packages/sdk/src/project.ts", "packages/sdk/src/ui.tsx", "layer"],
    ["packages/contracts/src/version/range.ts", "packages/contracts/src/mod/identity.ts", "group"],
    [
      "packages/runtime/src/preload/host-bridge.ts",
      "packages/runtime/src/renderer/session.ts",
      "realm",
    ],
    [
      "packages/installer/src/target/index.ts",
      "packages/installer/src/platform/macos/index.ts",
      "layer",
    ],
    ["packages/cli/tests/read.test.ts", "packages/sdk/tests/helper.ts", "foreign-private"],
    ["packages/cli/tests/read.test.ts", "packages/sdk/src/project.ts", "foreign-private"],
  ] as const) {
    expect(evaluateGraph([witness(path, target)])).toContainEqual({ path, target, line: 2, rule });
  }
});

function withTree(files: Record<string, string>, inspect: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "geomodforge-architecture-"));
  try {
    for (const [path, contents] of Object.entries(files)) write(root, path, contents);
    inspect(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
    expect(existsSync(root)).toBe(false);
  }
}

function write(root: string, path: string, contents: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function library(name: string, dependencies: Record<string, string> = {}): string {
  return JSON.stringify({
    name: `@geomodforge/${name}`,
    dependencies,
    exports: { ".": { import: "./dist/index.js", types: "./dist/index.d.ts" } },
  });
}

test("AC3: production scan resolves inherited aliases from their defining directory", () => {
  withTree(
    {
      "package.json": '{"name":"fixture"}',
      "tsconfig.json": '{"extends":"./config/base.json"}',
      "config/base.json":
        '{"compilerOptions":{"paths":{"private-target":["../packages/installer/src/target/select.js"]}}}',
      "packages/installer/package.json": library("installer"),
      "packages/installer/src/index.ts": 'export { select } from "./operations/index.js";',
      "packages/installer/src/operations/index.ts": 'export { select } from "../target/select.js";',
      "packages/installer/src/target/select.ts": "export const select = 1;",
      "scripts/consumer.ts": "export const allowed = 1;",
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
      write(root, "scripts/consumer.ts", '\nimport "private-target";');
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [
          {
            path: "scripts/consumer.ts",
            line: 2,
            target: "private-target",
            rule: "foreign-private",
          },
        ],
      });
      const lock = readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url), "utf8");
      expect(
        scanArchitecture(root, lock.replace(/^ {6}rolldown: [0-9].*$/gm, "      rolldown: 0.0.0")),
      ).toEqual({
        status: 1,
        findings: [
          {
            path: "pnpm-lock.yaml",
            line: 1,
            target: expect.stringContaining("Rolldown pin mismatch"),
            rule: "toolchain",
          },
        ],
      });
      write(root, "config/base.json", '{"compilerOptions":{"baseUrl":"."}}');
      expect(scanArchitecture(root).findings).toContainEqual({
        path: "tsconfig.json",
        line: 1,
        target: expect.stringContaining("baseUrl"),
        rule: "config",
      });
    },
  );
});

test("AC3: production parser checks TSX, erased imports, hosts and consumers", () => {
  withTree(
    {
      "package.json": '{"devDependencies":{"@electron/asar":"4.3.4","vitest":"5.1.2"}}',
      "packages/sdk/package.json": library("sdk"),
      "packages/sdk/src/index.ts": 'export { project } from "./project.js";',
      "packages/sdk/src/project.ts": "export const project = 1;",
      "packages/sdk/src/ui.tsx":
        'import { project } from "./project.js"; export const ui = <div>{project}</div>;',
      "packages/sdk/tests/local.test.ts":
        'import "@geomodforge/sdk"; import "../package.json"; import "../src/project.js"; import "./helper.ts"; import "vitest";',
      "packages/sdk/tests/helper.ts": "export const helper = 1;",
      "packages/contracts/package.json": library("contracts"),
      "packages/contracts/src/index.ts": 'export { id } from "./mod/identity.js";',
      "packages/contracts/src/mod/identity.ts": "export const id = 1;",
      "packages/authoring/package.json": library("authoring", {
        "@geomodforge/contracts": "workspace:*",
      }),
      "packages/authoring/src/index.ts": 'export { author } from "./project/author.js";',
      "packages/authoring/src/project/author.ts":
        'export { id as author } from "@geomodforge/contracts";',
      "packages/runtime/src/preload/entry.ts": 'import "../shared/shared.js";',
      "packages/runtime/src/shared/shared.ts": "export const shared = 1;",
      "packages/runtime/src/renderer/session.ts": "export type session = string;",
      "packages/installer/package.json": library("installer", {
        "@geomodforge/asar-source": "workspace:*",
      }),
      "packages/installer/src/index.ts": "export const status = 1;",
      "packages/installer/src/staging/archive.ts": 'import "@geomodforge/asar-source";',
      "packages/bindings/package.json": library("bindings", { "@electron/asar": "4.3.4" }),
      "packages/bindings/src/index.ts": "export const generate = 1;",
      "packages/bindings/src/source/macos/path.ts": 'import "@electron/asar";',
      "packages/asar-source/package.json": library("asar-source"),
      "packages/asar-source/src/index.ts": 'export { read } from "./archive/reader.js";',
      "packages/asar-source/src/archive/reader.ts":
        'import "node:crypto"; import "node:util"; import "node:buffer"; import type { FileHandle } from "node:fs/promises"; export const read = 1;',
      "packages/installer/src/target/select.ts": "export const select = 1;",
      "packages/installer/src/platform/macos/write.ts": "export const write = 1;",
    },
    (root) => {
      const acyclic = scanArchitecture(root);
      expect(acyclic).toEqual({ status: 0, findings: [] });
      expect(acyclic.findings.filter(({ rule }) => rule === "group-cycle")).toEqual([]);
      const cases = [
        [
          "packages/installer/src/staging/alternate.ts",
          'import "@geomodforge/bindings";',
          "@geomodforge/bindings",
          "workspace-dependency",
        ],
        [
          "packages/bindings/src/discovery/path.ts",
          'import "../source/macos/path.js";',
          "../source/macos/path.js",
          "layer",
        ],
        [
          "packages/bindings/src/discovery/reader.ts",
          'import "@electron/asar";',
          "@electron/asar",
          "host",
        ],
        [
          "packages/installer/src/operations/sibling.ts",
          'import "@geomodforge/asar-source";',
          "@geomodforge/asar-source",
          "workspace-dependency",
        ],
        [
          "packages/installer/src/staging/deep.ts",
          'import "@geomodforge/asar-source/archive/reader";',
          "@geomodforge/asar-source/archive/reader",
          "foreign-private",
        ],
        [
          "packages/asar-source/src/archive/filesystem.ts",
          'import { open } from "node:fs/promises";',
          "node:fs/promises",
          "host",
        ],
        [
          "packages/asar-source/src/archive/process.ts",
          'import "node:child_process";',
          "node:child_process",
          "host",
        ],
        ["packages/asar-source/src/index.ts", 'import "node:crypto";', "node:crypto", "host"],
        [
          "packages/sdk/src/project.ts",
          'export type bad = typeof import("./ui.js");',
          "./ui.js",
          "layer",
        ],
        [
          "packages/contracts/src/version/range.ts",
          'import "../mod/identity.js";',
          "../mod/identity.js",
          "group",
        ],
        [
          "packages/runtime/src/preload/host-bridge.ts",
          'import type { session } from "../renderer/session.js";',
          "../renderer/session.js",
          "realm",
        ],
        ["packages/runtime/src/shared/shared.ts", 'import "node:fs";', "node:fs", "host"],
        ["packages/runtime/src/shared/bare.ts", 'require("fs");', "fs", "host"],
        [
          "packages/installer/src/target/read.ts",
          'import "@geomodforge/asar-source";',
          "@geomodforge/asar-source",
          "workspace-dependency",
        ],
        [
          "packages/installer/src/target/select.ts",
          'import "../platform/macos/write.js";',
          "../platform/macos/write.js",
          "layer",
        ],
        [
          "scripts/use.ts",
          'import "../packages/sdk/src/project.js";',
          "../packages/sdk/src/project.js",
          "foreign-private",
        ],
        ["scripts/dynamic.mjs", "import(target);", "<computed>", "constructed-target"],
        ["scripts/invalid.ts", "const = 4;", "Unexpected token", "syntax"],
        [
          "packages/cli/tests/private.test.ts",
          'import "../../sdk/tests/helper.js";',
          "../../sdk/tests/helper.js",
          "foreign-private",
        ],
        [
          "packages/cli/tests/private-query.test.ts",
          'type T = typeof import("../../sdk/src/project.js");',
          "../../sdk/src/project.js",
          "foreign-private",
        ],
      ] as const;
      for (const [path, code] of cases) write(root, path, `\n${code}`);
      const result = scanArchitecture(root);
      expect(result.status).toBe(1);
      expect(result.findings.filter(({ rule }) => rule === "group-cycle")).toEqual([
        { path: "packages/sdk/src/project.ts", line: 2, target: "./ui.js", rule: "group-cycle" },
        { path: "packages/sdk/src/ui.tsx", line: 1, target: "./project.js", rule: "group-cycle" },
      ]);
      for (const [path, , target, rule] of cases) {
        expect(result.findings).toContainEqual({ path, line: 2, target, rule });
      }
    },
  );
});

test.each([
  [
    "cli",
    '{"name":"@geomodforge/cli","bin":{"geomodforge":"./dist/geomodforge.js"}}',
    ["geomodforge.ts"],
  ],
  [
    "runtime",
    '{"name":"@geomodforge/runtime"}',
    ["main/entry.ts", "preload/entry.ts", "renderer/entry.ts", "worker/entry.ts"],
  ],
] as const)("AC3: %s requires its source entries", (pkg, manifest, sources) => {
  const path = `packages/${pkg}/package.json`;
  const entries = sources.map((source) => `packages/${pkg}/src/${source}`);
  withTree({ [path]: manifest }, (root) => {
    expect(scanArchitecture(root)).toEqual({
      status: 1,
      findings: entries.map((target) => ({ path, line: 1, target, rule: "entry" })),
    });
    for (const entry of entries) write(root, entry, "export {};");
    expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
    write(root, path, JSON.stringify({ ...JSON.parse(manifest), main: "./dist/index.js" }));
    expect(scanArchitecture(root)).toEqual({
      status: 1,
      findings: [{ path, line: 1, target: "main", rule: "entry" }],
    });
  });
});

const contractsRoot = "@geomodforge/contracts";
const sdkRoot = "@geomodforge/sdk";
const contractsFiles = {
  "packages/contracts/package.json": library("contracts"),
  "packages/contracts/src/index.ts": "export type key = string;",
};
const sdkFiles = {
  "packages/sdk/package.json": library("sdk"),
  "packages/sdk/src/index.ts": "export type project = string;",
};

test("AC3: a prohibited manifest dependency fails even without a source import", () => {
  const path = "packages/contracts/package.json";
  withTree(
    {
      ...contractsFiles,
      ...sdkFiles,
      [path]: library("contracts", { [sdkRoot]: "workspace:*" }),
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [{ path, line: 1, target: sdkRoot, rule: "workspace-dependency" }],
      });
    },
  );
});

test("AC3: a permitted workspace import still needs a declaration", () => {
  const manifest = "packages/authoring/package.json";
  const path = "packages/authoring/src/index.ts";
  withTree(
    {
      ...contractsFiles,
      [manifest]: library("authoring", { [contractsRoot]: "workspace:*" }),
      [path]: `import type { key } from "${contractsRoot}";`,
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
      write(root, manifest, library("authoring"));
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [{ path, line: 1, target: contractsRoot, rule: "workspace-dependency" }],
      });
    },
  );
});

test("AC3: root tooling permissions do not extend to checker modules", () => {
  const path = "scripts/checks/architecture-owners.ts";
  const source = `import type { key } from "${contractsRoot}";`;
  withTree(
    {
      ...contractsFiles,
      "package.json": JSON.stringify({
        devDependencies: { [contractsRoot]: "workspace:*", tsdown: "0.23.8" },
      }),
      "scripts/consumer.ts": source,
      "scripts/checks/check-architecture.ts": 'import "tsdown";',
      [path]: `${source}\nimport "tsdown";\nimport "rolldown/utils";`,
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [
          { path, line: 1, target: contractsRoot, rule: "workspace-dependency" },
          { path, line: 2, target: "tsdown", rule: "host" },
          { path, line: 3, target: "rolldown/utils", rule: "host" },
        ],
      });
    },
  );
});

test("AC3: declarations are parsed and owned fixture data resolves as leaves", () => {
  const declaration = "packages/contracts/src/version/ambient.d.ts";
  const fixture = "packages/contracts/tests/fixtures/value.json";
  const foreign = "packages/sdk/tests/read.ts";
  withTree(
    {
      ...contractsFiles,
      [declaration]: 'import type { Stats } from "node:fs";',
      [fixture]: '{"value":1}',
      "packages/contracts/tests/read.ts": 'import "./fixtures/value.json";',
      [foreign]: 'import "../../contracts/tests/fixtures/value.json";',
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [
          { path: declaration, line: 1, target: "node:fs", rule: "host" },
          {
            path: foreign,
            line: 1,
            target: "../../contracts/tests/fixtures/value.json",
            rule: "foreign-private",
          },
        ],
      });
    },
  );
});

test("AC3: singleton entries do not own descendants and unknown source is unowned", () => {
  const preload = "packages/runtime/src/preload/entry/private.ts";
  const unknown = "packages/sdk/src/unknown/extra.ts";
  withTree(
    {
      "packages/runtime/src/preload/entry.ts": "export {};",
      [preload]: "export {};",
      [unknown]: "export {};",
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [preload, unknown].map((path) => ({
          path,
          line: 1,
          target: path,
          rule: "unowned",
        })),
      });
    },
  );
});

test("AC3: default and star exports are rejected independently", () => {
  const path = "packages/sdk/src/index.ts";
  withTree(
    {
      ...sdkFiles,
      [path]: 'export default 1;\nexport * from "./project.js";',
      "packages/sdk/src/project.ts": "export const project = 1;",
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [1, 2].map((line) => ({ path, line, target: "export", rule: "named-exports" })),
      });
    },
  );
});

test("AC3: a foreign public root cannot be consumed through an alias", () => {
  const path = "scripts/consumer.ts";
  withTree(
    {
      ...contractsFiles,
      "package.json": JSON.stringify({ devDependencies: { [contractsRoot]: "workspace:*" } }),
      "tsconfig.json":
        '{"compilerOptions":{"paths":{"public-root":["./packages/contracts/src/index.ts"]}}}',
      [path]: 'import "public-root";',
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [{ path, line: 1, target: "public-root", rule: "foreign-private" }],
      });
    },
  );
});

test("AC3: renderer and worker may import only SDK types", () => {
  const renderer = "packages/runtime/src/renderer/entry.ts";
  const worker = "packages/runtime/src/worker/entry.ts";
  withTree(
    {
      ...sdkFiles,
      "packages/runtime/package.json": JSON.stringify({
        name: "@geomodforge/runtime",
        dependencies: { [sdkRoot]: "workspace:*" },
      }),
      "packages/runtime/src/main/entry.ts": "export {};",
      "packages/runtime/src/preload/entry.ts": "export {};",
      [renderer]: `import type { project } from "${sdkRoot}";`,
      [worker]: `import type { project } from "${sdkRoot}";`,
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
      write(root, renderer, `import { type project } from "${sdkRoot}";`);
      write(root, worker, `export { type project } from "${sdkRoot}";`);
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [renderer, worker].map((path) => ({
          path,
          line: 1,
          target: sdkRoot,
          rule: "workspace-dependency",
        })),
      });
      for (const path of [renderer, worker]) write(root, path, `import "${sdkRoot}";`);
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [renderer, worker].map((path) => ({
          path,
          line: 1,
          target: sdkRoot,
          rule: "workspace-dependency",
        })),
      });
    },
  );
});

test("AC3: emitted declaration targets and package fallback after a paths miss resolve", () => {
  withTree(
    {
      ...sdkFiles,
      "tsconfig.json": '{"compilerOptions":{"paths":{"*":["./overrides/*"]}}}',
      "packages/authoring/package.json": library("authoring", { [sdkRoot]: "workspace:*" }),
      "packages/authoring/src/index.ts": `import type { project } from "${sdkRoot}";`,
      "packages/sdk/src/project/types.d.ts": "export type item = string;",
      "packages/sdk/src/project/view/index.tsx": "export const view = 1;",
      "packages/sdk/src/ui.ts":
        'import type { item } from "./project/types.js";\nimport { view } from "./project/view";',
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
      write(
        root,
        "tsconfig.json",
        JSON.stringify({
          compilerOptions: { paths: { [sdkRoot]: ["./packages/sdk/src/index.ts"] } },
        }),
      );
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [
          {
            path: "packages/authoring/src/index.ts",
            line: 1,
            target: sdkRoot,
            rule: "foreign-private",
          },
        ],
      });
    },
  );
});

test("AC3: a triple-slash Node type directive requires host access", () => {
  const declaration = "packages/contracts/src/version/host.d.ts";
  withTree({ ...contractsFiles, [declaration]: "export type host = string;" }, (root) => {
    expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
    write(root, declaration, '/// <reference types="node" />\nexport type host = NodeJS.Platform;');
    expect(scanArchitecture(root)).toEqual({
      status: 1,
      findings: [{ path: declaration, line: 1, target: "node", rule: "host" }],
    });
  });
});

test("SDK allows type-only web imports from its production dependency", () => {
  const path = "packages/sdk/src/ui.ts";
  const target = "@solidjs/web";
  withTree(
    {
      ...sdkFiles,
      "packages/sdk/package.json": library("sdk", { [target]: "2.0.4" }),
      [path]: `import type { JSX } from "${target}";`,
    },
    (root) => {
      expect(scanArchitecture(root)).toEqual({ status: 0, findings: [] });
      write(root, path, `import { render } from "${target}";`);
      expect(scanArchitecture(root)).toEqual({
        status: 1,
        findings: [{ path, line: 1, target, rule: "host" }],
      });
    },
  );
});

test("qualification tooling may use the contracts root with assigned type and runtime access", () => {
  const contracts = "@geomodforge/contracts";
  const selection = "scripts/qualification/selection.ts";
  const paths = "scripts/qualification/paths.ts";
  withTree(
    {
      "package.json": JSON.stringify({
        name: "fixture",
        devDependencies: { [contracts]: "workspace:*" },
      }),
      "packages/contracts/package.json": library("contracts"),
      "packages/contracts/src/index.ts": "export type gameBuildKey = string;",
      "packages/installer/package.json": library("installer"),
      "packages/installer/src/index.ts": "export {};",
      "packages/installer/src/operations/status.ts": "export {}; ",
      "scripts/check-preflight.ts": "export {};",
      [paths]: `import { macBundleName } from "${contracts}";`,
      [selection]: [
        `import type { gameBuildKey } from "${contracts}";`,
        `import "${contracts}";`,
        `import type { gameBuildKey as deep } from "${contracts}/build";`,
        'import "../check-preflight.ts";',
        'import "../../packages/installer/src/operations/status.ts";',
      ].join("\n"),
    },
    (root) => {
      expect(scanArchitecture(root).findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: selection, line: 2, rule: "workspace-dependency" }),
          expect.objectContaining({ path: selection, line: 3, rule: "foreign-private" }),
          expect.objectContaining({ path: selection, line: 4, rule: "group" }),
          expect.objectContaining({ path: selection, line: 5, rule: "foreign-private" }),
        ]),
      );
      expect(scanArchitecture(root).findings).not.toContainEqual(
        expect.objectContaining({ path: selection, line: 1 }),
      );
      expect(scanArchitecture(root).findings).not.toContainEqual(
        expect.objectContaining({ path: paths }),
      );
    },
  );
});

test("script groups are owned only in their own directory", () => {
  const swapped = ["scripts/checks/selection.ts", "scripts/qualification/architecture-graph.ts"];
  expect(swapped.map(identifyOwner)).toEqual([undefined, undefined]);
  expect(identifyOwner("scripts/qualification/selection.ts")?.group).toBe("selection");
  expect(identifyOwner("scripts/checks/architecture-graph.ts")?.group).toBe("architecture-graph");
  withTree(Object.fromEntries(swapped.map((path) => [path, "export {};"])), (root) => {
    expect(scanArchitecture(root)).toEqual({
      status: 1,
      findings: swapped.map((path) => ({ path, line: 1, target: path, rule: "unowned" })),
    });
  });
});

test("release composition can access contracts and its two groups", () => {
  const root = "packages/release/src/index.ts";
  const agreement = "packages/release/src/agreement/check.ts";
  const image = "packages/release/src/image/encode.ts";
  const manifests = new Map([
    ["release", { dependencies: { "@geomodforge/contracts": "workspace:*" } }],
  ]);
  expect(
    evaluateGraph(
      [
        witness(root, agreement),
        witness(root, image),
        witness(image, agreement),
        witness(agreement, "packages/contracts/src/index.ts", {
          canonical: true,
          spelling: "@geomodforge/contracts",
        }),
      ],
      manifests,
    ),
  ).toEqual([]);
  expect(evaluateGraph([witness(agreement, image)], manifests)).toMatchObject([{ rule: "group" }]);
  expect(
    evaluateGraph(
      [
        witness(agreement, "packages/asar-source/src/index.ts", {
          canonical: true,
          spelling: "@geomodforge/asar-source",
        }),
      ],
      manifests,
    ),
  ).toMatchObject([{ rule: "workspace-dependency" }]);
});

test("release policy groups allow hash and byte operations and refuse filesystem access", () => {
  const groups = [
    "packages/release/src/agreement/check.ts",
    "packages/release/src/image/encode.ts",
  ];
  for (const path of groups) {
    const source = identifyOwner(path);
    if (!source) throw new Error(`Unowned fixture: ${path}`);
    const builtin = (spelling: string): edge => ({
      path,
      spelling,
      line: 1,
      typeOnly: false,
      builtin: true,
      source,
    });
    const manifests = new Map();
    expect(evaluateGraph([builtin("node:crypto"), builtin("node:buffer")], manifests)).toEqual([]);
    expect(evaluateGraph([builtin("node:fs/promises")], manifests)).toMatchObject([
      { path, target: "node:fs/promises", rule: "host" },
    ]);
  }
});

test("authoring policy can use contracts and SDK roots but cannot use host APIs or runtime internals", () => {
  const path = "packages/authoring/src/project/resolve.ts";
  const source = identifyOwner(path);
  if (!source) throw new Error(`Unowned fixture: ${path}`);
  const manifests = new Map([
    [
      "authoring",
      {
        dependencies: {
          "@geomodforge/contracts": "workspace:*",
          "@geomodforge/sdk": "workspace:*",
        },
      },
    ],
  ]);
  expect(
    evaluateGraph(
      [
        witness(path, "packages/contracts/src/index.ts", {
          canonical: true,
          spelling: "@geomodforge/contracts",
        }),
        witness(path, "packages/sdk/src/index.ts", {
          canonical: true,
          spelling: "@geomodforge/sdk",
        }),
      ],
      manifests,
    ),
  ).toEqual([]);
  expect(
    evaluateGraph(
      [
        witness(path, "packages/runtime/src/shared/model.ts", { typeOnly: true }),
        { path, spelling: "node:fs/promises", line: 1, typeOnly: false, builtin: true, source },
      ],
      manifests,
    ),
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: "foreign-private" }),
      expect.objectContaining({ rule: "host" }),
    ]),
  );
});
