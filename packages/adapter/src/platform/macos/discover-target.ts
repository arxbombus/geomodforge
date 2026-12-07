import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { readSteamFields } from "../../release/steam-fields.ts";

const manifestName = "appmanifest_940230.acf";
const limit = 1024 * 1024;

async function canonical(path: string) {
  if ((await realpath(path)) !== path) throw new Error(`Redirected Steam path: ${path}`);
  return path;
}

async function readFields(path: string, root: string) {
  const file = await open(
    await canonical(path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) throw new Error("Invalid Steam file size or type.");
    const bytes = Buffer.alloc(info.size + 1);
    let bytesRead = 0;
    while (bytesRead < bytes.length) {
      const read = await file.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead);
      if (!read.bytesRead) break;
      bytesRead += read.bytesRead;
    }
    const after = await file.stat();
    const current = await stat(path);
    if (
      bytesRead !== info.size ||
      after.ctimeMs !== info.ctimeMs ||
      after.size !== info.size ||
      current.ino !== info.ino ||
      current.dev !== info.dev ||
      current.ctimeMs !== info.ctimeMs
    ) {
      throw new Error("Steam file changed during discovery.");
    }
    return readSteamFields(bytes.subarray(0, bytesRead), root);
  } finally {
    await file.close();
  }
}

export async function discoverSteamTarget(
  primary = join(homedir(), "Library", "Application Support", "Steam"),
) {
  await canonical(primary);
  const libraries = new Set([primary]);
  const entries = await readFields(
    join(primary, "steamapps", "libraryfolders.vdf"),
    "libraryfolders",
  );
  for (const [key, entry] of entries) {
    if (!/^\d+$/.test(key)) continue;
    const path: unknown = entry instanceof Map ? entry.get("path") : undefined;
    if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path) {
      throw new Error("Invalid Steam library path.");
    }
    libraries.add(await canonical(path));
  }

  const targets = [];
  for (const library of libraries) {
    const manifestPath = join(library, "steamapps", manifestName);
    let fields: Awaited<ReturnType<typeof readFields>>;
    try {
      fields = await readFields(manifestPath, "appstate");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const directory = fields.get("installdir");
    if (fields.get("appid") !== "940230" || directory !== "Geoplanetical") {
      throw new Error("Unexpected Geoplanetical Steam identity or install directory.");
    }
    const gameRoot = await canonical(join(library, "steamapps", "common", directory));
    const bundle = await canonical(join(gameRoot, "Geoplanetical.app"));
    if (!(await stat(bundle)).isDirectory()) throw new Error("Expected a game bundle directory.");
    targets.push({ gameRoot, manifestPath });
  }
  const [target] = targets;
  if (targets.length !== 1 || !target) throw new Error("Expected one Steam installation.");
  return target;
}
