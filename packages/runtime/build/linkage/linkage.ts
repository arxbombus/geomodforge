import { rendererLinkage } from "@geomodforge/contracts";
import { browserExports } from "./browser-exports.ts";

const commands = [
  { name: "geomodforge_treasury_read", rules: false, operation: "read" },
  { name: "geomodforge_treasury_credit", rules: true, operation: "credit" },
] as const;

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
    "if (geo.geomodforgeTreasury) {",
    ...commands.map(
      ({ name, rules, operation }) =>
        `  geo.command("${name}", { rules: ${rules} }, (args) => geo.geomodforgeTreasury.${operation}(args));`,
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
  const pins = { plugin: "3.0.1", compiler: "2.0.3", solid: "2.0.4", web: "2.0.4" };
  const browser = await browserExports(pins);
  const manifest = {
    version: 1,
    wrapper: `globalThis.${rendererLinkage.broker}(document.currentScript, factory)`,
    broker: rendererLinkage.broker,
    roles: rendererLinkage.roles,
    runtimeRange,
    pins,
    imports: browser.imports,
    reservedCommands: commands.map(({ name }) => name),
  };
  const names = Object.fromEntries(commands.map(({ operation, name }) => [operation, name]));
  return { worker, manifest, names, rendererEntry: browser.entry, rendererPlugin: browser.plugin };
}
