import { readFile } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, resolve } from "node:path";
import { rendererLinkage, type rendererLinkageManifest } from "@geomodforge/contracts";
import solid from "@solidjs/vite-plugin";
import { build } from "vite";
import { authoredProject, type buildModRequest, type compiledPage } from "../model.js";
import { linkScript } from "./link-script.js";

const facade = "\0geomodforge:author-page";
const browserPackages = Object.values(rendererLinkage.specifiers);

function entry(root: string, name: string, extension: string) {
  const path = resolve(root, name);
  const local = relative(root, path);
  if (isAbsolute(name) || local === ".." || local.startsWith("../") || extname(path) !== extension)
    throw new Error(`Expected a project-relative ${extension} entry.`);
  return path;
}

export async function compilePage(
  request: buildModRequest,
  manifest: rendererLinkageManifest,
): Promise<compiledPage> {
  const root = resolve(request.projectDirectory);
  const tsx = entry(root, request.tsxEntry, ".tsx");
  const output = await build({
    root,
    configFile: false,
    envDir: false,
    mode: "production",
    publicDir: false,
    logLevel: "silent",
    resolve: { conditions: ["module", "browser", "production"] },
    plugins: [
      {
        name: "geomodforge-author-page",
        enforce: "pre",
        resolveId(id) {
          if (id === facade) return id;
        },
        load(id) {
          if (id === facade)
            return `export { ${authoredProject.page} } from ${JSON.stringify(tsx)};`;
          if (!/\.[cm]?[jt]sx?$/u.test(id) && !id.startsWith("\0"))
            throw new Error(`Unsupported renderer dependency: ${basename(id)}.`);
        },
      },
      solid(manifest.authorTransform),
    ],
    build: {
      write: false,
      minify: false,
      sourcemap: false,
      assetsInlineLimit: 0,
      rolldownOptions: {
        input: facade,
        preserveEntrySignatures: "strict",
        external: (id) => browserPackages.some((name) => id === name || id.startsWith(`${name}/`)),
        output: { format: "es" },
      },
    },
  });
  if (Array.isArray(output) || !("output" in output) || output.output.length !== 1)
    throw new Error("Expected one renderer chunk with no assets.");
  const chunk = output.output[0];
  if (chunk?.type !== "chunk" || chunk.dynamicImports.length)
    throw new Error("Unexpected renderer output dependencies.");
  if (
    chunk.moduleIds.some((id) =>
      rendererLinkage.implementationPackages.some((name) => id.includes(`/node_modules/${name}/`)),
    )
  )
    throw new Error("Renderer contains a bundled Solid implementation.");
  const script = linkScript(chunk.code, manifest);
  if (request.cssEntry === undefined) return { script };
  const style = await readFile(entry(root, request.cssEntry, ".css"));
  if (/@import\b|url\s*\(/iu.test(style.toString("utf8")))
    throw new Error("Expected a self-contained renderer stylesheet.");
  return { script, style };
}
