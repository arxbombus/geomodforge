import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

export async function bundleSpace(path: string): Promise<bigint> {
  const entry = await lstat(path, { bigint: true });
  if (!entry.isDirectory()) return entry.size;
  let total = entry.size;
  for (const name of await readdir(path)) total += await bundleSpace(join(path, name));
  return total;
}
