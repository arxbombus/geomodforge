import { rendererLinkage, type rendererLinkageManifest } from "@geomodforge/contracts";
import { parseSync, Visitor } from "vite";
import { authoredProject } from "../model.js";

export function linkScript(source: string, manifest: rendererLinkageManifest): string {
  const parsed = parseSync("entry.js", source);
  if (
    parsed.errors.length ||
    parsed.module.dynamicImports.length ||
    parsed.module.importMetas.length
  )
    throw new Error("Invalid renderer script or residual module syntax.");
  const names = new Set<string>();
  new Visitor({
    Identifier(node) {
      names.add(node.name);
    },
  }).visit(parsed.program);
  const fresh = (base: string) => {
    while (names.has(base)) base += "_";
    names.add(base);
    return base;
  };
  const imports = fresh("hostImports");
  const register = fresh("registerPage");
  let body = "";
  let cursor = 0;
  let page: string | undefined;
  for (const node of parsed.program.body) {
    if (!node.type.startsWith("Export") && node.type !== "ImportDeclaration") continue;
    body += source.slice(cursor, node.start);
    if (node.type === "ImportDeclaration") {
      if (!node.specifiers.length) throw new Error("Expected named renderer imports.");
      for (const binding of node.specifiers) {
        if (binding.type !== "ImportSpecifier" || binding.imported.type !== "Identifier")
          throw new Error("Expected named renderer imports.");
        const key = rendererLinkage.resolveImport(
          manifest.imports,
          String(node.source.value),
          binding.imported.name,
        );
        body += `const ${binding.local.name} = ${imports}[${JSON.stringify(key)}];\n`;
      }
    } else if (
      node.type === "ExportNamedDeclaration" &&
      !node.source &&
      !node.declaration &&
      node.specifiers.length === 1
    ) {
      const binding = node.specifiers[0];
      if (
        page ||
        binding?.local.type !== "Identifier" ||
        binding.exported.type !== "Identifier" ||
        binding.exported.name !== authoredProject.page
      )
        throw new Error("Expected one named page export.");
      page = binding.local.name;
    } else {
      throw new Error("Unexpected renderer export.");
    }
    cursor = node.end;
  }
  if (!page) throw new Error("Missing named page export.");
  body += source.slice(cursor);
  const classic = `(() => {
    "use strict";
    const factory = (${imports}) => {
      ${body}
      return ${register} => ${register}(${page});
    };
    ${manifest.wrapper};
  })();\n`;
  if (parseSync("entry.js", classic, { sourceType: "script" }).errors.length)
    throw new Error("Renderer script cannot run as a classic script.");
  return classic;
}
