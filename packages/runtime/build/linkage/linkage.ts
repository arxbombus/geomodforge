import { readFile } from "node:fs/promises";
import {
  rendererLinkage,
  type rendererLinkageManifest,
  treasuryCommand,
  treasuryFacet,
  treasuryIssuedOptions,
  treasuryOperation,
} from "@geomodforge/contracts";
import { browserExports } from "./browser-exports.ts";

const commands = Object.values(treasuryOperation).map((operation) => ({
  operation,
  name: treasuryCommand[operation],
  rules: treasuryIssuedOptions[operation].rules,
}));

function workerRecipe(nativeRecords: readonly (readonly string[])[]) {
  const reserved = new Set<string>();
  for (const { name } of commands) {
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(name) || reserved.has(name))
      throw new Error(`Invalid or duplicate treasury command: ${name}`);
    reserved.add(name);
  }
  for (const names of nativeRecords) {
    const seen = new Set(reserved);
    for (const name of names) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(name) || seen.has(name))
        throw new Error(`Invalid, duplicate or reserved native command: ${name}`);
      seen.add(name);
    }
  }
  return [
    '"use strict";',
    `if (geo.${treasuryFacet}) {`,
    ...commands.map(
      ({ name, rules, operation }) =>
        `  geo.command("${name}", { rules: ${rules} }, (args) => geo.${treasuryFacet}.${operation}(args));`,
    ),
    "}",
    "",
  ].join("\n");
}

export async function createLinkage(
  runtimeRange: string,
  nativeRecords: readonly (readonly string[])[],
) {
  const worker = workerRecipe(nativeRecords);
  const [project, runtime] = await Promise.all(
    ["../../../../package.json", "../../package.json"].map(async (path) =>
      JSON.parse(await readFile(new URL(path, import.meta.url), "utf8")),
    ),
  );
  const { pinKeys, toolSpecifiers } = rendererLinkage;
  const pins = {
    [pinKeys.plugin]: project.devDependencies[toolSpecifiers.plugin],
    [pinKeys.compiler]: project.devDependencies[toolSpecifiers.compiler],
    [pinKeys.solid]: runtime.dependencies[rendererLinkage.specifiers.solid],
    [pinKeys.web]: runtime.dependencies[rendererLinkage.specifiers.web],
  };
  const browser = await browserExports(pins);
  const manifest: rendererLinkageManifest = {
    [rendererLinkage.fields.version]: rendererLinkage.version,
    [rendererLinkage.fields.wrapper]: rendererLinkage.wrapper,
    [rendererLinkage.fields.authorTransform]: rendererLinkage.authorTransform,
    [rendererLinkage.fields.broker]: rendererLinkage.broker,
    [rendererLinkage.fields.roles]: rendererLinkage.roles,
    [rendererLinkage.fields.runtimeRange]: runtimeRange,
    [rendererLinkage.fields.pins]: pins,
    [rendererLinkage.fields.imports]: browser.imports,
    [rendererLinkage.fields.reservedCommands]: commands.map(({ name }) => name),
  };
  return { worker, manifest, rendererPlugin: browser.plugin };
}
