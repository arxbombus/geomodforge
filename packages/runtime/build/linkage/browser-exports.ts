import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { rendererLinkage } from "@geomodforge/contracts";

const runtime = new URL("../../", import.meta.url);
type browserModule = { specifier: string; url: string; names: string[] };

export async function browserExports(pins: { solid: string; web: string }) {
  const specifiers = Object.values(rendererLinkage.specifiers);
  for (const [key, specifier] of Object.entries(rendererLinkage.specifiers)) {
    const manifest = new URL(`node_modules/${specifier}/package.json`, runtime);
    const { version } = JSON.parse(await readFile(manifest, "utf8"));
    if (version !== pins[key as keyof typeof pins])
      throw new Error(`Unexpected ${specifier} version`);
  }
  const modules: browserModule[] = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "--conditions=browser",
        "--conditions=production",
        "--input-type=module",
        "--eval",
        `const modules = await Promise.all(${JSON.stringify(specifiers)}.map(async specifier => ({
      specifier,
      url: import.meta.resolve(specifier),
      names: Object.keys(await import(specifier)),
    })));
    process.stdout.write(JSON.stringify(modules));`,
      ],
      { cwd: runtime, encoding: "utf8" },
    ),
  );
  modules.sort((a, b) => (a.specifier < b.specifier ? -1 : Number(a.specifier > b.specifier)));
  const paths = new Map(modules.map(({ specifier, url }) => [specifier, fileURLToPath(url)]));
  const imports = modules.flatMap(({ specifier, names }) =>
    names.sort().map((name) => ({
      [rendererLinkage.fields.specifier]: specifier,
      [rendererLinkage.fields.name]: name,
      [rendererLinkage.fields.hostKey]: rendererLinkage.hostKey(specifier, name),
    })),
  );
  return {
    imports,
    plugin: {
      name: "geomodforge-solid-browser-exports",
      resolveId(id: string) {
        return paths.get(id);
      },
    },
  };
}
