import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  compiledFormatVersion,
  decodeCompiledDescriptor,
  type nativeManifest,
  nativePackage,
  rendererRoleRows,
  reservedDescriptorKey,
  reservedDescriptorPath,
  resultKind,
} from "@geomodforge/contracts";
import type { modDefinition } from "@geomodforge/sdk";
import type { compiledPage } from "../model.js";

async function requireFresh(path: string) {
  const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (existing) throw new Error(`Destination already exists: ${path}.`);
}

export async function writeFolder({
  destination,
  mod,
  runtimeRange,
  worker,
  page,
}: {
  destination: string;
  mod: modDefinition;
  runtimeRange: string;
  worker: Uint8Array;
  page: compiledPage;
}) {
  const native: nativeManifest = {
    id: mod.id,
    name: mod.name,
    version: mod.version,
    contentApi: nativePackage.contentApi,
    tier: nativePackage.tier,
    requires: [],
    script: nativePackage.worker,
    locales: { [nativePackage.locale]: nativePackage.localeFile },
    data: { [reservedDescriptorKey]: reservedDescriptorPath },
  };
  const rows = page.style
    ? [rendererRoleRows.script, rendererRoleRows.style]
    : [rendererRoleRows.script];
  const descriptor = {
    formatVersion: compiledFormatVersion,
    sdkRange: mod.sdkRange,
    runtimeRange,
    requiredCapabilities: mod.capabilities.required,
    optionalCapabilities: mod.capabilities.optional,
    roles: rows.map(({ role, path }) => ({ role, path })),
  };
  const inventory = new Map<string, string | Uint8Array>([
    [nativePackage.manifest, JSON.stringify(native)],
    [nativePackage.localeFile, JSON.stringify({})],
    [nativePackage.worker, worker],
    [reservedDescriptorPath, JSON.stringify(descriptor)],
    [rendererRoleRows.script.path, page.script],
  ]);
  if (page.style) inventory.set(rendererRoleRows.style.path, page.style);
  const decoded = decodeCompiledDescriptor(descriptor);
  if (decoded.kind !== resultKind.ok) throw new Error(decoded.diagnostic.message);
  if (
    decoded.value.roles.length !== rows.length ||
    decoded.value.roles.some(
      (row, index) => row.path !== rows[index]?.path || !inventory.has(row.path),
    )
  )
    throw new Error("Renderer inventory disagrees with the compiled descriptor.");

  const output = resolve(destination);
  await requireFresh(output);
  await mkdir(dirname(output), { recursive: true });
  const staging = await mkdtemp(join(dirname(output), `.${basename(output)}-`));
  try {
    for (const [member, content] of inventory) {
      const path = join(staging, member);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }
    await requireFresh(output);
    await rename(staging, output);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
