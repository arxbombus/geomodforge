import { runtimeRealms } from "@geomodforge/contracts";

type externalScope = {
  manifest: "own" | "root";
  development: boolean;
  packages?: readonly string[];
  spellings?: readonly string[];
  typeOnly?: boolean;
};

export type owner = {
  package: string;
  group: string;
  layer: "model" | "policy" | "effect" | "composition";
  kind: "source" | "test" | "metadata" | "consumer";
  targets: readonly string[];
  realm?: string;
  node?: boolean | readonly string[];
  external?: readonly externalScope[];
};

const groups: Readonly<Record<string, readonly [owner["layer"], ...string[]]>> = {
  "contracts/index": [
    "composition",
    "diagnostics",
    "build",
    "mod",
    "version",
    "session",
    "read-record",
  ],
  "contracts/diagnostics": ["model"],
  "contracts/build": ["model", "diagnostics", "read-record"],
  "contracts/mod": ["model", "diagnostics", "read-record"],
  "contracts/version": ["model"],
  "contracts/session": ["model", "mod/identity", "read-record"],
  "contracts/read-record": ["model"],
  "sdk/index": ["composition", "version", "project", "ui", "gameplay", "vocabulary"],
  "sdk/version": ["model"],
  "sdk/gameplay": ["model", "vocabulary"],
  "sdk/project": ["model", "vocabulary"],
  "sdk/vocabulary": ["model"],
  "sdk/ui": ["policy", "project", "gameplay"],
  "cli/geomodforge": ["composition", "commands"],
  "cli/commands": ["composition", "reporting"],
  "cli/reporting": ["effect"],
  "runtime/shared": ["model"],
  "runtime/main/entry": [
    "composition",
    "shared",
    "main/native-inventory",
    "main/durable-launch",
    "main/admission",
    "main/resource-host",
  ],
  "runtime/main/durable-launch": ["policy"],
  "runtime/main/native-inventory": ["effect", "shared"],
  "runtime/main/admission": ["policy", "shared"],
  "runtime/main/resource-host": ["effect", "shared"],
  "runtime/preload/entry": ["composition", "shared", "preload/host-bridge"],
  "runtime/preload/host-bridge": ["effect", "shared"],
  "runtime/renderer/entry": [
    "composition",
    "shared",
    "renderer/contributions",
    "renderer/session",
    "renderer/mount",
    "renderer/generation-loader",
  ],
  "runtime/renderer/contributions": ["effect", "shared"],
  "runtime/renderer/session": ["policy", "shared"],
  "runtime/renderer/generation-loader": ["effect", "shared"],
  "runtime/renderer/mount": ["policy", "shared"],
  "runtime/worker/entry": ["composition", "shared", "worker/campaign", "worker/treasury"],
  "runtime/worker/campaign": ["policy", "shared"],
  "runtime/worker/treasury": ["policy", "shared"],
  "installer/index": ["composition", "operations", "model"],
  "installer/operations": [
    "composition",
    "model",
    "target",
    "platform",
    "platform/files",
    "staging",
    "transaction",
  ],
  "installer/model": ["model"],
  "installer/target": ["policy", "model"],
  "installer/platform": ["composition", "model", "platform/macos"],
  "installer/platform/macos": ["effect", "model"],
  "installer/platform/files": ["effect", "model"],
  "installer/staging": ["effect", "model"],
  "installer/transaction": ["effect", "model"],
  "authoring/index": ["composition", "model", "project", "project/input", "compile", "package"],
  "authoring/model": ["model"],
  "authoring/project": ["policy", "model"],
  "authoring/project/input": ["effect", "model"],
  "authoring/compile": ["effect", "model"],
  "authoring/package": ["effect", "model"],
  "bindings/index": ["composition", "generate-bindings", "targets"],
  "bindings/generate-bindings": ["composition", "targets", "source", "discovery", "emission"],
  "bindings/targets": ["model"],
  "bindings/discovery": ["policy", "targets"],
  "bindings/emission": ["policy", "targets"],
  "bindings/source": ["effect", "targets"],
  "release/index": ["composition", "agreement", "image"],
  "release/agreement": ["policy"],
  "release/image": ["policy", "agreement"],
  "asar-source/index": ["composition", "archive"],
  "asar-source/archive": ["effect"],
  "repository/select-specimen": ["composition", "selection", "paths", "inventory"],
  "repository/qualify-mac": [
    "composition",
    "trial",
    "paths",
    "inventory",
    "launch-observation",
    "receipt-faults",
    "observe-spawn",
  ],
  "repository/trial": ["composition", "paths", "inventory", "tooling"],
  "repository/selection": ["composition", "paths", "inventory"],
  "repository/paths": ["effect"],
  "repository/inventory": ["effect", "paths"],
  "repository/launch-observation": ["policy"],
  "repository/observe-spawn": ["effect"],
  "repository/receipt-faults": ["composition", "paths", "inventory"],
  "repository/check-architecture": ["composition", "architecture-graph", "architecture-owners"],
  "repository/architecture-graph": ["policy", "architecture-owners"],
  "repository/architecture-owners": ["model"],
};

// Each script directory owns only its own groups, so a file name cannot borrow another
// directory's layer, targets or access.
const scriptGroups = {
  qualification: [
    "select-specimen",
    "selection",
    "paths",
    "inventory",
    "trial",
    "qualify-mac",
    "launch-observation",
    "receipt-faults",
    "observe-spawn",
  ],
  checks: ["check-architecture", "architecture-graph", "architecture-owners"],
};

export const libraryPrefix = "@geomodforge/";

const libraryExport = { import: "./dist/index.js", types: "./dist/index.d.ts" };
const cliBin = { geomodforge: "./dist/geomodforge.js" };

export function entrySpec(pkg: string) {
  if (pkg === "cli") return { sources: ["geomodforge.ts"], bin: cliBin, forbidMain: true };
  if (pkg === "runtime")
    return { sources: runtimeRealms.map((realm) => `${realm}/entry.ts`), forbidMain: true };
  return { sources: ["index.ts"], exports: { ".": libraryExport } };
}

export const checkerParser = {
  scope: "tsdown",
  manifest: "rolldown/package.json",
  module: "rolldown/utils",
};

const rootDevelopment = { manifest: "root", development: true } as const;
const ownProduction = { manifest: "own", development: false } as const;
const testExternal: readonly externalScope[] = [
  { manifest: "own", development: true },
  { ...rootDevelopment, packages: ["vitest", "@electron/asar"] },
];

const checkerAccess: Readonly<Record<string, Pick<owner, "node" | "external">>> = {
  "qualify-mac": {
    node: [
      "node:child_process",
      "node:events",
      "node:fs/promises",
      "node:os",
      "node:path",
      "node:readline/promises",
      "node:timers/promises",
      "node:util",
      "node:zlib",
    ],
  },
  trial: { node: ["node:child_process", "node:fs/promises", "node:os", "node:path", "node:util"] },
  "observe-spawn": { node: ["node:child_process", "node:events"] },
  "receipt-faults": { node: ["node:fs/promises", "node:path"] },
  "check-architecture": {
    node: true,
    external: [
      {
        ...rootDevelopment,
        spellings: [
          checkerParser.scope,
          `${checkerParser.scope}/package.json`,
          "typescript/package.json",
        ],
      },
    ],
  },
  "checks-test": { node: true, external: [{ ...rootDevelopment, spellings: ["vitest"] }] },
};

const installerNode: Readonly<Record<string, readonly string[]>> = {
  operations: ["node:path"],
  "platform/macos": [
    "node:child_process",
    "node:crypto",
    "node:fs",
    "node:fs/promises",
    "node:path",
    "node:util",
  ],
  "platform/files": ["node:crypto", "node:fs", "node:fs/promises", "node:os", "node:path"],
  staging: ["node:buffer", "node:crypto", "node:fs", "node:fs/promises", "node:path"],
  transaction: ["node:crypto", "node:fs", "node:fs/promises", "node:path"],
};

const packageExternal: Readonly<Record<string, readonly externalScope[]>> = {
  sdk: [{ ...ownProduction, typeOnly: true, spellings: ["@solidjs/web"] }],
  cli: [ownProduction],
};

const authoringAccess: Readonly<Record<string, Pick<owner, "node" | "external">>> = {
  "project/input": {
    node: ["node:path"],
    external: [{ ...ownProduction, spellings: ["vite"] }],
  },
  compile: {
    node: ["node:fs/promises", "node:path", "node:module"],
    external: [{ ...ownProduction, spellings: ["vite", "@solidjs/vite-plugin"] }],
  },
  package: { node: ["node:fs/promises", "node:path"] },
};

export const workspaceTargets: Readonly<Record<string, readonly string[]>> = {
  bindings: ["contracts", "asar-source"],
  installer: ["contracts", "asar-source"],
  runtime: ["contracts", "sdk"],
  release: ["contracts"],
  authoring: ["contracts", "sdk"],
  cli: ["contracts", "authoring", "installer"],
};

const singletonGroups = new Set([
  "index",
  "read-record",
  "geomodforge",
  "run-cli",
  "run-installer",
  ...runtimeRealms.map((realm) => `${realm}/entry`),
]);

export function identifyOwner(path: string): owner | undefined {
  if (path.startsWith("packages/runtime/build/linkage/"))
    return {
      package: "runtime",
      group: "build/linkage",
      kind: "source",
      layer: "composition",
      targets: [],
      node: true,
    };
  const [, pkg = "repository", location, relative = ""] =
    /^packages\/([^/]+)\/(src|tests)\/(.+)$/.exec(path) ?? [];
  const metadata = /^(?:packages\/([^/]+)\/)?package\.json$/.exec(path);
  if (metadata)
    return {
      package: metadata[1] ?? "repository",
      group: "metadata",
      kind: "metadata",
      layer: "composition",
      targets: [],
    };
  if (location === "tests")
    return {
      package: pkg,
      group: "tests",
      kind: "test",
      layer: "composition",
      targets: [],
      node: true,
      external:
        pkg === "runtime" && relative === "page-generation.test.ts"
          ? [...testExternal, { ...rootDevelopment, spellings: ["jsdom", "vite"] }]
          : pkg === "runtime" && relative === "package-contract/realm-outputs.test.ts"
            ? [...testExternal, { ...rootDevelopment, spellings: ["jsdom"] }]
            : testExternal,
    };
  const example = /^(examples\/[^/]+)\/(.+)$/.exec(path);
  if (example?.[1]) {
    return {
      package: example[1],
      group: "examples",
      external: [ownProduction],
      kind: example[2] === "package.json" ? "metadata" : "consumer",
      layer: "composition",
      targets: [],
    };
  }

  const module = relative.replace(/\.[^.]+$/, "");
  const segments = module.split("/");
  const realm =
    pkg === "runtime" && runtimeRealms.some((name) => name === segments[0])
      ? segments[0]
      : undefined;
  let group = pkg === "runtime" && realm ? segments.slice(0, 2).join("/") : (segments[0] ?? "");
  if (pkg === "authoring" && module === "project/input") group = module;
  if (pkg === "installer" && group === "platform") {
    const nested = segments.slice(0, 2).join("/");
    if (groups[`installer/${nested}`]) group = nested;
  }
  if (pkg === "repository") {
    if (!path.startsWith("scripts/") && !/^[^/]+\.config\./.test(path)) return undefined;
    if (path === "scripts/test-support/platform-gates.ts") {
      return {
        package: pkg,
        group: "platform-gates",
        kind: "test",
        layer: "composition",
        targets: [],
        external: [{ ...rootDevelopment, spellings: ["vitest"] }],
      };
    }
    if (path === "scripts/qualification/qualify-mac.test.ts") {
      return {
        package: pkg,
        group: "qualification-Mac-test",
        kind: "test",
        layer: "composition",
        targets: ["launch-observation", "inventory", "receipt-faults", "observe-spawn"],
        node: ["node:child_process", "node:fs/promises", "node:os", "node:path"],
        external: [{ ...rootDevelopment, spellings: ["vitest"] }],
      };
    }
    if (path === "scripts/qualification/select-specimen.test.ts") {
      return {
        package: pkg,
        group: "qualification-test",
        kind: "test",
        layer: "composition",
        targets: ["selection", "paths", "inventory"],
        external: [{ ...rootDevelopment, spellings: ["vitest"] }],
      };
    }
    if (path.startsWith("scripts/qualification/")) {
      group = path.slice("scripts/qualification/".length).replace(/\.ts$/, "");
    } else if (!path.startsWith("scripts/checks/"))
      return {
        package: pkg,
        group: "tooling",
        kind: "consumer",
        layer: "composition",
        targets: [],
        node: true,
        external: [rootDevelopment],
      };
    if (path === "scripts/checks/check-architecture.test.ts") {
      return {
        package: pkg,
        group: "checks-test",
        ...checkerAccess["checks-test"],
        kind: "test",
        layer: "composition",
        targets: ["check-architecture", "architecture-graph", "architecture-owners"],
      };
    }
    if (path.startsWith("scripts/checks/"))
      group = path.slice("scripts/checks/".length).replace(/\.ts$/, "");
    const directory = path.startsWith("scripts/qualification/") ? "qualification" : "checks";
    if (!scriptGroups[directory].includes(group)) return undefined;
  }
  if (singletonGroups.has(group) && relative !== `${group}.ts`) return undefined;
  const row = groups[`${pkg}/${group}`];
  if (!row) return undefined;
  const [layer, ...targets] = row;
  return {
    package: pkg,
    group,
    layer,
    targets,
    kind: "source",
    ...(realm ? { realm } : {}),
    node:
      pkg === "release" && (group === "agreement" || group === "image")
        ? ["node:buffer", "node:crypto"]
        : pkg === "installer"
          ? (installerNode[group] ?? false)
          : pkg === "cli" || (layer === "effect" && ["asar-source", "bindings"].includes(pkg)),
    ...(pkg === "bindings" && group === "source"
      ? { external: [{ ...ownProduction, spellings: ["@electron/asar"] }] }
      : {}),
    ...(pkg === "runtime" && group === "renderer/mount"
      ? { external: [{ ...ownProduction, spellings: ["@solidjs/web"] }] }
      : {}),
    ...(pkg === "runtime" && group === "renderer/generation-loader"
      ? { external: [{ ...ownProduction, spellings: ["@solidjs/web", "solid-js"] }] }
      : {}),
    ...(packageExternal[pkg] ? { external: packageExternal[pkg] } : {}),
    ...(pkg === "repository" ? checkerAccess[group] : undefined),
    ...(pkg === "authoring" ? authoringAccess[group] : undefined),
  };
}

export const findingRule = {
  host: "host",
  foreignPrivate: "foreign-private",
  workspaceDependency: "workspace-dependency",
  group: "group",
  privateConsumer: "private-consumer",
  realm: "realm",
  layer: "layer",
  groupCycle: "group-cycle",
  namedExports: "named-exports",
  entry: "entry",
  toolchain: "toolchain",
  manifest: "manifest",
  unowned: "unowned",
  config: "config",
  syntax: "syntax",
  constructedTarget: "constructed-target",
  unresolvedInternal: "unresolved-internal",
} as const;
