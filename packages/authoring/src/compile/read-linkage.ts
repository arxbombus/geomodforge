import { readFile } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { join } from "node:path";
import {
  nativePackage,
  readRecord,
  rendererLinkage,
  type rendererLinkageManifest,
} from "@geomodforge/contracts";

const { fields, pinKeys, specifiers, toolSpecifiers } = rendererLinkage;

async function version(specifier: string, from: string): Promise<unknown> {
  const path = findPackageJSON(specifier, from);
  return path && readRecord(JSON.parse(await readFile(path, "utf8")))?.version;
}

export async function readLinkage(runtimeDirectory: string) {
  const directory = join(runtimeDirectory, rendererLinkage.directory);
  const [json, worker] = await Promise.all([
    readFile(join(directory, rendererLinkage.manifest), "utf8"),
    readFile(join(directory, nativePackage.worker)),
  ]);
  const raw = readRecord(JSON.parse(json));
  const transform = readRecord(raw?.[fields.authorTransform]);
  const options = readRecord(transform?.solid);
  const roles = readRecord(raw?.[fields.roles]);
  const pins = readRecord(raw?.[fields.pins]);
  const imports = raw?.[fields.imports];
  const commands = raw?.[fields.reservedCommands];
  if (
    !raw ||
    raw[fields.version] !== rendererLinkage.version ||
    raw[fields.broker] !== rendererLinkage.broker ||
    raw[fields.wrapper] !== rendererLinkage.wrapper ||
    roles?.script !== rendererLinkage.roles.script ||
    roles.optionalStyle !== rendererLinkage.roles.optionalStyle ||
    transform?.compiler !== rendererLinkage.authorTransform.compiler ||
    Object.keys(transform).length !== 2 ||
    options?.generate !== rendererLinkage.authorTransform.solid.generate ||
    Object.keys(options).length !== 1 ||
    typeof raw[fields.runtimeRange] !== "string" ||
    !pins ||
    !Array.isArray(imports) ||
    !Array.isArray(commands) ||
    !commands.every((name) => typeof name === "string")
  )
    throw new Error("Invalid renderer linkage manifest.");

  const pluginPath = findPackageJSON(toolSpecifiers.plugin, import.meta.url);
  if (!pluginPath) throw new Error("Solid plugin metadata is missing.");
  const installed = {
    [pinKeys.plugin]: version(toolSpecifiers.plugin, import.meta.url),
    [pinKeys.compiler]: version(toolSpecifiers.compiler, pluginPath),
    [pinKeys.solid]: version(specifiers.solid, import.meta.url),
    [pinKeys.web]: version(specifiers.web, import.meta.url),
  };
  await Promise.all(
    Object.values(pinKeys).map(async (key) => {
      const installedVersion = await installed[key];
      if (typeof installedVersion !== "string" || pins[key] !== installedVersion)
        throw new Error(`Unexpected renderer linkage pin: ${key}.`);
    }),
  );
  const keys = new Set<string>();
  for (const item of imports) {
    const row = readRecord(item);
    const specifier = row?.[fields.specifier];
    const name = row?.[fields.name];
    const key = row?.[fields.hostKey];
    if (
      (specifier !== specifiers.web && specifier !== specifiers.solid) ||
      typeof name !== "string" ||
      !/^[$\w]+$/u.test(name) ||
      key !== rendererLinkage.hostKey(specifier, name) ||
      keys.has(key)
    )
      throw new Error("Invalid or duplicate renderer import row.");
    keys.add(key);
  }
  return { manifest: raw as rendererLinkageManifest, worker };
}
