import {
  entrySpec,
  findingRule,
  libraryPrefix,
  type owner,
  workspaceTargets,
} from "./architecture-owners.ts";

export type finding = { path: string; line: number; target: string; rule: string };
export type edge = {
  path: string;
  line: number;
  spelling: string;
  typeOnly: boolean;
  source: owner;
  targetPath?: string;
  target?: owner;
  canonical?: boolean;
  builtin?: boolean;
};

const rank = { model: 0, policy: 1, effect: 1, composition: 2 };

function allowsWorkspace(source: owner, target: owner, typeOnly: boolean, path: string): boolean {
  if (source.package === "repository" && source.group === "selection") {
    return target.package === "contracts" && typeOnly;
  }
  if (
    source.package === "repository" &&
    [
      "architecture-owners",
      "paths",
      "select-specimen",
      "trial",
      "qualify-mac",
      "launch-observation",
      "receipt-faults",
      "qualification-Mac-test",
    ].includes(source.group)
  ) {
    return target.package === "contracts" && !typeOnly;
  }
  if (source.kind === "consumer") return true;
  if (source.package === "runtime" && target.package === "bindings") {
    return source.kind === "test" && path.startsWith("packages/runtime/tests/package-contract/");
  }
  if (!workspaceTargets[source.package]?.includes(target.package)) return false;
  if (target.package === "asar-source") {
    return source.package === "bindings" ? source.group === "source" : source.group === "staging";
  }
  if (source.package === "runtime" && target.package === "sdk") {
    return typeOnly && (source.realm === "renderer" || source.realm === "worker");
  }
  return true;
}

function directRules(edge: edge, manifests: ReadonlyMap<string, manifest>): string[] {
  const { source, target } = edge;
  if (!target) return hostAllowed(edge, manifests) ? [] : [findingRule.host];
  if (target.package === "runtime" && target.group === "build/linkage") {
    return edge.path === "scripts/build-runtime.ts" ||
      source.group === "build/linkage" ||
      (edge.path === "packages/runtime/tests/page-generation.test.ts" &&
        edge.targetPath === "packages/runtime/build/linkage/linkage.ts")
      ? []
      : [findingRule.foreignPrivate];
  }
  if (edge.targetPath === "scripts/test-support/platform-gates.ts" && source.kind === "test") {
    return [];
  }
  if (target.package !== source.package) {
    if (!edge.canonical || target.kind !== "source") return [findingRule.foreignPrivate];
    const hasDeclaration = declared(
      manifests.get(source.package),
      externalName(edge.spelling),
      source.kind !== "source" || source.package === "repository",
    );
    return hasDeclaration && allowsWorkspace(source, target, edge.typeOnly, edge.path)
      ? []
      : [findingRule.workspaceDependency];
  }
  if (source.kind === "test") {
    if (source.package === "repository" && !source.targets.includes(target.group))
      return [findingRule.group];
    return [];
  }
  if (target.kind === "test" || target.kind === "metadata") return [findingRule.privateConsumer];
  if (source.kind === "consumer") return [];
  const rules: string[] = [];
  if (target.realm && target.realm !== source.realm) rules.push(findingRule.realm);
  if (
    rank[target.layer] > rank[source.layer] ||
    (rank[source.layer] === 1 && rank[target.layer] === 1 && source.layer !== target.layer)
  )
    rules.push(findingRule.layer);
  const group =
    source.group === "session" &&
    target.group === "mod" &&
    /\/mod\/identity\.ts$/.test(edge.targetPath ?? "")
      ? "mod/identity"
      : target.group;
  if (group !== source.group && !source.targets.includes(group)) rules.push(findingRule.group);
  return rules;
}

function groupKey(owner: owner): string {
  return `${owner.package}/${owner.group}`;
}

export function evaluateGraph(
  edges: readonly edge[],
  manifests: ReadonlyMap<string, manifest> = new Map(),
): finding[] {
  const findings: finding[] = [];
  const graph = new Map<string, Set<string>>();
  for (const edge of edges) {
    const rules = directRules(edge, manifests);
    for (const rule of rules)
      findings.push({ path: edge.path, line: edge.line, target: edge.spelling, rule });
    if (edge.source.kind !== "source" || edge.target?.kind !== "source") continue;
    const from = groupKey(edge.source);
    const to = groupKey(edge.target);
    if (from === to || edge.source.package !== edge.target.package) continue;
    const destinations = graph.get(from) ?? new Set<string>();
    destinations.add(to);
    graph.set(from, destinations);
  }
  function reaches(from: string, to: string, seen: Set<string>): boolean {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return [...(graph.get(from) ?? [])].some((next) => reaches(next, to, seen));
  }
  for (const edge of edges) {
    if (edge.source.kind !== "source" || edge.target?.kind !== "source") continue;
    const from = groupKey(edge.source);
    const to = groupKey(edge.target);
    if (graph.get(from)?.has(to) && reaches(to, from, new Set())) {
      findings.push({
        path: edge.path,
        line: edge.line,
        target: edge.spelling,
        rule: findingRule.groupCycle,
      });
    }
  }
  return findings;
}

export type manifest = {
  name?: string;
  version?: string;
  exports?: Record<string, Record<string, string>>;
  main?: string;
  bin?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

export function externalName(spelling: string): string {
  return spelling
    .split("/")
    .slice(0, spelling.startsWith("@") ? 2 : 1)
    .join("/");
}

function declared(
  manifest: manifest | undefined,
  dependency: string,
  development: boolean,
): boolean {
  return Boolean(
    manifest?.dependencies?.[dependency] ??
      manifest?.peerDependencies?.[dependency] ??
      manifest?.optionalDependencies?.[dependency] ??
      (development ? manifest?.devDependencies?.[dependency] : undefined),
  );
}

function hostAllowed(edge: edge, manifests: ReadonlyMap<string, manifest>): boolean {
  const { source, spelling, typeOnly, builtin } = edge;
  if (builtin && source.package === "asar-source" && source.kind === "source") {
    return (
      source.group === "archive" &&
      (["node:buffer", "node:crypto", "node:util"].includes(spelling) ||
        (spelling === "node:fs/promises" && typeOnly))
    );
  }
  if (builtin && source.package === "repository") {
    const qualificationBuiltins: Record<string, string[]> = {
      "select-specimen": ["node:child_process", "node:fs/promises", "node:path", "node:util"],
      selection: ["node:path"],
      paths: ["node:fs/promises", "node:os", "node:path"],
      inventory: ["node:crypto", "node:fs", "node:fs/promises", "node:path"],
      "qualification-test": [
        "node:child_process",
        "node:crypto",
        "node:fs/promises",
        "node:os",
        "node:path",
      ],
    };
    const allowed = qualificationBuiltins[source.group];
    if (allowed) return allowed.includes(spelling);
  }
  if (builtin) return source.node === true || (source.node || []).includes(spelling);
  const pkg = externalName(spelling);
  return (
    source.external?.some(
      (scope) =>
        (!scope.packages || scope.packages.includes(pkg)) &&
        (!scope.spellings || scope.spellings.includes(spelling)) &&
        (!scope.typeOnly || typeOnly) &&
        declared(
          manifests.get(scope.manifest === "root" ? "repository" : source.package),
          pkg,
          scope.development,
        ),
    ) ?? false
  );
}

export function evaluateSourceExport(
  source: owner,
  path: string,
  line: number,
  kind: "default" | "star" | undefined,
): finding | undefined {
  if (kind && source.kind === "source" && source.package !== "repository") {
    return { path, line, target: "export", rule: findingRule.namedExports };
  }
}

function matchesEntries(
  actual: Record<string, string> | undefined,
  expected: Record<string, string>,
): boolean {
  return (
    !!actual &&
    Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) => actual[key] === value)
  );
}

export function evaluateManifests(
  manifests: ReadonlyMap<string, manifest>,
  files: ReadonlyMap<string, owner>,
) {
  const workspace = new Map<string, string>();
  const entries = new Map<string, string>();
  const findings: finding[] = [];
  for (const [pkg, metadata] of manifests) {
    if (pkg === "repository" || pkg.startsWith("examples/")) continue;
    const path = `packages/${pkg}/package.json`;
    const report = (target: string) =>
      findings.push({ path, line: 1, target, rule: findingRule.entry });
    if (metadata.name) workspace.set(metadata.name, pkg);
    if (metadata.name !== `${libraryPrefix}${pkg}`) report("name");
    const spec = entrySpec(pkg);
    const validExports = spec.exports
      ? Object.keys(metadata.exports ?? {}).length === 1 &&
        matchesEntries(metadata.exports?.["."], spec.exports["."])
      : metadata.exports === undefined;
    const validBin = spec.bin ? matchesEntries(metadata.bin, spec.bin) : metadata.bin === undefined;
    if (spec.forbidMain && metadata.main !== undefined) report("main");
    if (!validExports) report("exports");
    if (!validBin) report("bin");
    for (const source of spec.sources) {
      const entry = `packages/${pkg}/src/${source}`;
      if (files.get(entry)?.kind !== "source") report(entry);
      else if (spec.exports && validExports && validBin) entries.set(pkg, entry);
    }
  }
  for (const [pkg, metadata] of manifests) {
    if (pkg === "repository" || pkg.startsWith("examples/")) continue;
    const dependencies = new Set(
      [
        metadata.dependencies,
        metadata.devDependencies,
        metadata.peerDependencies,
        metadata.optionalDependencies,
      ].flatMap((section) => Object.keys(section ?? {})),
    );
    for (const target of dependencies) {
      const targetPackage =
        workspace.get(target) ??
        (target.startsWith(libraryPrefix) ? target.slice(libraryPrefix.length) : undefined);
      // Bound output tests consume the binding selectors; runtime entries cannot import them.
      const runtimeTestDependency =
        pkg === "runtime" &&
        targetPackage === "bindings" &&
        metadata.devDependencies?.[target] !== undefined &&
        metadata.dependencies?.[target] === undefined &&
        metadata.peerDependencies?.[target] === undefined &&
        metadata.optionalDependencies?.[target] === undefined;
      if (
        targetPackage !== undefined &&
        !runtimeTestDependency &&
        !workspaceTargets[pkg]?.includes(targetPackage)
      ) {
        findings.push({
          path: `packages/${pkg}/package.json`,
          line: 1,
          target,
          rule: findingRule.workspaceDependency,
        });
      }
    }
  }
  return { workspace, entries, findings };
}
