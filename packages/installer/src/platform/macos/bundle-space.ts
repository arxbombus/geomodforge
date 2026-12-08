import { lstat, readdir, readlink, realpath } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { isBackupComponent } from "@geomodforge/contracts";

export async function inspectBundleSpace(bundle: string) {
  const root = await lstat(bundle, { bigint: true });
  async function visit(path: string): Promise<bigint> {
    const entry = await lstat(path, { bigint: true });
    if (entry.dev !== root.dev) throw new Error(`Foreign bundle member: ${path}`);
    if (entry.isSymbolicLink()) {
      const target = await readlink(path);
      if (isAbsolute(target) || backupComponent(target))
        throw new Error(`Unsafe bundle link: ${path}`);
      const resolved = await realpath(path);
      if (!resolved.startsWith(bundle + sep) || backupComponent(resolved))
        throw new Error(`Bundle link leaves the run: ${path}`);
      return entry.size;
    }
    if (entry.isFile() && entry.nlink === 1n) return entry.size;
    if (!entry.isDirectory()) throw new Error(`Unexpected or shared bundle member: ${path}`);
    let bytes = entry.size;
    for (const name of await readdir(path)) {
      if (backupComponent(name)) throw new Error(`Backup entry in the bundle: ${path}`);
      bytes += await visit(join(path, name));
    }
    return bytes;
  }
  return visit(bundle);
}

function backupComponent(path: string) {
  return path.split(sep).some(isBackupComponent);
}
