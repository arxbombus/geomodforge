import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import {
  type edge,
  evaluateGraph,
  evaluateManifests,
  evaluateSourceExport,
  externalName,
  type finding,
  type manifest,
} from "./architecture-graph.ts";
import {
  checkerParser,
  findingRule,
  identifyOwner,
  libraryPrefix,
  type owner,
} from "./architecture-owners.ts";

const toolRoot = resolve(import.meta.dirname, "../..");
const require = createRequire(import.meta.url);
const sourceSuffix = /\.(?:[cm]?[jt]s|[jt]sx)$/;
type node = {
  type: string;
  start: number;
  source?: node | null;
  callee?: node;
  arguments?: node[];
  exported?: node | null;
  local?: node;
  name?: string;
  value?: unknown;
  importKind?: string;
  exportKind?: string;
  moduleReference?: node;
  expression?: node;
};
type parser = (
  path: string,
  code: string,
) => {
  program: node;
  errors: { message: string; labels: { start: number }[] }[];
};
type paths = Record<string, string[]>;

function json<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadParser(lock: string): parser {
  const scoped = createRequire(require.resolve(checkerParser.scope));
  const tsdown = json<manifest>(require.resolve(`${checkerParser.scope}/package.json`)).version;
  const installed = json<manifest>(scoped.resolve(checkerParser.manifest)).version;
  const snapshots = lock.split(/^snapshots:\s*$/m).at(-1) ?? "";
  const importer =
    lock
      .split(/^ {2}\.:\s*$/m)
      .at(-1)
      ?.split(/^ {2}\S/m)[0] ?? "";
  const selected = /^ {6}tsdown:\n {8}specifier: .*\n {8}version: (\S+)/m.exec(importer)?.[1];
  const block = snapshots
    .split(/^ {2}(?=\S)/m)
    .find((chunk) => chunk.startsWith(`tsdown@${selected}:\n`));
  const expected = /^ {6}rolldown: (\S+)/m.exec(block ?? "")?.[1];
  if (
    !selected ||
    !tsdown ||
    selected.split("(")[0] !== tsdown ||
    !expected ||
    installed !== expected
  ) {
    throw new Error(
      `Rolldown pin mismatch: lock ${expected ?? "missing"}, installed ${installed ?? "missing"}`,
    );
  }
  const { parseSync } = scoped(checkerParser.module) as { parseSync?: parser };
  if (!parseSync) throw new Error("Rolldown parseSync unavailable");
  return parseSync;
}

function pathsOrigin(config: string, seen = new Set<string>()): string | undefined {
  if (seen.has(config)) throw new Error("Circular tsconfig extends");
  seen.add(config);
  const contents = readFileSync(config, "utf8")
    .replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (token) =>
      token.startsWith('"') ? token : "",
    )
    .replace(/"(?:\\.|[^"\\])*"|,(\s*[}\]])/g, (token, closing) => closing ?? token);
  const { compilerOptions, extends: parent } = JSON.parse(contents) as {
    compilerOptions?: { paths?: paths };
    extends?: string | string[];
  };
  if (compilerOptions?.paths) return dirname(config);
  const parents = typeof parent === "string" ? [parent] : (parent ?? []);
  for (const entry of [...parents].reverse()) {
    const candidate = resolve(dirname(config), entry);
    const inherited =
      entry.startsWith(".") || entry.startsWith("/")
        ? existsSync(candidate) && candidate.endsWith(".json")
          ? candidate
          : `${candidate}.json`
        : createRequire(config).resolve(entry);
    const origin = pathsOrigin(inherited, new Set(seen));
    if (origin) return origin;
  }
  return undefined;
}

function loadPaths(config: string, root: string): paths {
  const compiler = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");
  function run(args: string[]) {
    return spawnSync(process.execPath, [compiler, "-p", config, ...args], {
      cwd: root,
      encoding: "utf8",
    });
  }
  const effective = run(["--showConfig"]);
  if (effective.status !== 0) throw new Error(effective.error?.message ?? effective.stdout.trim());
  const { compilerOptions } = JSON.parse(effective.stdout) as {
    compilerOptions: { paths?: paths; baseUrl?: string };
  };
  if (compilerOptions.baseUrl !== undefined) throw new Error("Unsupported compiler option baseUrl");
  const diagnostics = run(["--noEmit", "--noCheck", "--emitDeclarationOnly", "false"]);
  if (diagnostics.status !== 0)
    throw new Error(diagnostics.error?.message ?? diagnostics.stdout.trim());
  if (!compilerOptions.paths) return {};
  const origin = pathsOrigin(config);
  if (!origin) throw new Error("Cannot locate paths definition");
  return Object.fromEntries(
    Object.entries(compilerOptions.paths).map(([key, values]) => [
      key,
      values.map((value) => relative(root, resolve(origin, value))),
    ]),
  );
}

function configFor(root: string, path: string): string | undefined {
  if (path.includes("/tests/") || path.endsWith(".test.ts")) {
    const tests = join(root, "tsconfig.tests.json");
    const pkg = /^packages\/[^/]+/.exec(path)?.[0];
    const local = pkg && join(root, pkg, "tests/tsconfig.json");
    if (local && existsSync(local)) return local;
    if (existsSync(tests)) return tests;
  }
  for (
    let dir = dirname(join(root, path));
    dir === root || dir.startsWith(`${root}/`);
    dir = dirname(dir)
  ) {
    const config = join(dir, "tsconfig.json");
    if (existsSync(config)) return config;
    if (dir === root) break;
  }
}

function aliasTargets(aliases: paths, spelling: string): string[] | undefined {
  if (Object.hasOwn(aliases, spelling)) return aliases[spelling];
  const matches = Object.keys(aliases).filter((key) => {
    const star = key.indexOf("*");
    return (
      star >= 0 &&
      spelling.length >= key.length - 1 &&
      spelling.startsWith(key.slice(0, star)) &&
      spelling.endsWith(key.slice(star + 1))
    );
  });
  matches.sort((a, b) => b.indexOf("*") - a.indexOf("*"));
  const key = matches[0];
  if (!key) return undefined;
  const star = key.indexOf("*");
  const middle = spelling.slice(star, spelling.length - (key.length - star - 1));
  return aliases[key]?.map((target) => target.replace("*", () => middle));
}

function* nodes(tree: unknown): Generator<node> {
  if (tree === null || typeof tree !== "object") return;
  if ("type" in tree && "start" in tree) yield tree as node;
  for (const child of Object.values(tree)) yield* nodes(child);
}

// Triple-slash type directives are only honored before the first statement.
function* typeDirectives(
  code: string,
  program: node,
): Generator<{ offset: number; types: string }> {
  const body = (program as { body?: node[] }).body;
  const header = code.slice(0, body?.[0]?.start ?? code.length);
  for (const match of header.matchAll(
    /^[ \t]*\/\/\/[ \t]*<reference\s+types\s*=\s*["']([^"']+)["'][^>]*\/>/gm,
  )) {
    yield { offset: match.index, types: match[1] as string };
  }
}

function dependency(node: node): { source: node | undefined; typeOnly: boolean } | undefined {
  switch (node.type) {
    case "TSImportType":
      return { source: node.source ?? undefined, typeOnly: true };
    case "TSImportEqualsDeclaration":
      if (node.moduleReference?.type === "TSExternalModuleReference") {
        return { source: node.moduleReference.expression, typeOnly: node.importKind === "type" };
      }
      return undefined;
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration": {
      if (!node.source) return undefined;
      // Inline type specifiers can leave an empty runtime import or export.
      const typeOnly = node.importKind === "type" || node.exportKind === "type";
      return { source: node.source, typeOnly };
    }
    case "ImportExpression":
      return { source: node.source ?? undefined, typeOnly: false };
    case "CallExpression":
      if (node.callee?.type === "Identifier" && node.callee.name === "require") {
        return { source: node.arguments?.[0], typeOnly: false };
      }
  }
}

export function scanArchitecture(
  root = toolRoot,
  lockSnapshot?: string,
): { status: number; findings: finding[] } {
  root = resolve(root);
  const findings: finding[] = [];
  const report = (path: string, line: number, target: string, rule: string) =>
    findings.push({ path, line, target, rule });
  let parse: parser;
  try {
    parse = loadParser(lockSnapshot ?? readFileSync(join(toolRoot, "pnpm-lock.yaml"), "utf8"));
  } catch (error) {
    report("pnpm-lock.yaml", 1, String(error), findingRule.toolchain);
    return { status: 1, findings };
  }

  const manifests = new Map<string, manifest>();
  const files = new Map<string, owner>();
  const active = globSync(
    [
      "*.config.*",
      "scripts/**/*",
      "examples/**/*",
      "packages/*/src/**/*",
      "packages/runtime/build/linkage/**/*",
      "packages/*/tests/**/*",
      "packages/*/package.json",
      "package.json",
    ],
    {
      cwd: root,
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/.cache/**",
        "**/references/**",
        "**/scratch/**",
        "**/playground/**",
      ],
    },
  );
  for (const path of active) {
    const source = identifyOwner(path);
    if (source?.kind === "metadata") {
      files.set(path, source);
      try {
        manifests.set(source.package, json<manifest>(join(root, path)));
      } catch (error) {
        report(path, 1, String(error), findingRule.manifest);
      }
    } else if (sourceSuffix.test(path) && statSync(join(root, path)).isFile()) {
      if (source) files.set(path, source);
      else report(path, 1, path, findingRule.unowned);
    } else if (source?.kind === "test" && statSync(join(root, path)).isFile()) {
      files.set(path, source);
    }
  }
  const { entries, workspace, findings: manifestFindings } = evaluateManifests(manifests, files);
  findings.push(...manifestFindings);
  function indexed(path: string): string | undefined {
    return [
      path.replace(/\.([cm]?)js$/, ".$1ts"),
      path.replace(/\.jsx?$/, ".tsx"),
      path.replace(/\.([cm]?)jsx?$/, ".d.$1ts"),
      path,
      `${path}.ts`,
      `${path}.tsx`,
      `${path}.d.ts`,
      `${path}/index.ts`,
      `${path}/index.tsx`,
      `${path}/index.d.ts`,
    ].find((candidate) => files.has(candidate));
  }
  const edges: edge[] = [];
  const configs = new Map<string, paths>();
  for (const [path, source] of files) {
    if (!sourceSuffix.test(path)) continue;
    const project = configFor(root, path);
    if (project && !configs.has(project)) {
      try {
        configs.set(project, loadPaths(project, root));
      } catch (error) {
        report(relative(root, project), 1, String(error), findingRule.config);
        configs.set(project, {});
      }
    }
    const code = readFileSync(join(root, path), "utf8");
    const lineAt = (offset: number) => code.slice(0, offset).split("\n").length;
    const parsed = parse(path, code);
    for (const error of parsed.errors)
      report(path, lineAt(error.labels[0]?.start ?? 0), error.message, findingRule.syntax);
    if (parsed.errors.length) continue;
    for (const { offset, types } of typeDirectives(code, parsed.program)) {
      edges.push({
        path,
        source,
        line: lineAt(offset),
        spelling: types,
        typeOnly: true,
        builtin: types === "node",
      });
    }
    for (const node of nodes(parsed.program)) {
      const exportKind =
        node.type === "ExportAllDeclaration"
          ? "star"
          : node.type === "ExportDefaultDeclaration" ||
              (node.type === "ExportSpecifier" &&
                (node.exported?.name === "default" || node.exported?.value === "default"))
            ? "default"
            : undefined;
      if (exportKind) {
        const finding = evaluateSourceExport(source, path, lineAt(node.start), exportKind);
        if (finding) findings.push(finding);
      }
      const reference = dependency(node);
      if (!reference) continue;
      const line = lineAt(node.start);
      const spelling = reference.source?.value;
      if (reference.source?.type !== "Literal" || typeof spelling !== "string") {
        report(path, line, "<computed>", findingRule.constructedTarget);
        continue;
      }
      const aliases = project ? aliasTargets(configs.get(project) ?? {}, spelling) : undefined;
      const pkgName = externalName(spelling);
      const pkg = workspace.get(pkgName);
      const isRelative = spelling.startsWith(".") || spelling.startsWith("/");
      const aliasPath = isRelative ? undefined : aliases?.map(indexed).find(Boolean);
      const publicEntry = !aliasPath && pkg && spelling === pkgName ? entries.get(pkg) : undefined;
      const targetPath = isRelative
        ? indexed(relative(root, resolve(root, dirname(path), spelling)))
        : (aliasPath ??
          publicEntry ??
          (pkg && spelling === `${pkgName}/package.json`
            ? indexed(`packages/${pkg}/package.json`)
            : undefined));
      const target = targetPath ? files.get(targetPath) : undefined;
      if (target && targetPath) {
        edges.push({
          path,
          source,
          line,
          spelling,
          targetPath,
          target,
          canonical: publicEntry !== undefined,
          typeOnly: reference.typeOnly,
        });
      } else if (isRelative) {
        report(path, line, spelling, findingRule.unresolvedInternal);
      } else if (pkg || spelling.startsWith(libraryPrefix)) {
        report(path, line, spelling, findingRule.foreignPrivate);
      } else {
        edges.push({
          path,
          source,
          line,
          spelling,
          typeOnly: reference.typeOnly,
          builtin: isBuiltin(spelling),
        });
      }
    }
  }
  findings.push(...evaluateGraph(edges, manifests));
  findings.sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.line - b.line ||
      a.rule.localeCompare(b.rule) ||
      a.target.localeCompare(b.target),
  );
  return { status: findings.length ? 1 : 0, findings };
}

if (import.meta.main) {
  const { findings, status } = scanArchitecture();
  for (const { path, line, rule, target } of findings)
    console.error(`${path}:${line} [${rule}] ${target}`);
  process.exitCode = status;
}
