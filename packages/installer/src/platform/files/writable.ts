import { constants } from "node:fs";
import { access, mkdtemp, open, rmdir, statfs } from "node:fs/promises";
import { join } from "node:path";

export async function checkWritable(root: string, parents: readonly string[], bytes: bigint) {
  const space = await statfs(root, { bigint: true });
  if (space.bavail * space.bsize < bytes) throw new Error("Insufficient transaction space.");
  for (const parent of new Set([root, ...parents])) {
    await access(parent, constants.W_OK | constants.X_OK);
    let probe: string;
    try {
      probe = await mkdtemp(join(parent, ".geomodforge-probe-"));
    } catch (error) {
      if (parent !== root && (error as NodeJS.ErrnoException).code === "EPERM")
        throw new Error(
          `macOS denied a write in ${parent}. Grant App Management to the terminal in System Settings → Privacy & Security.`,
          { cause: error },
        );
      throw error;
    }
    await rmdir(probe);
  }
}

export async function syncDirectory(path: string) {
  await using handle = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  await handle.sync();
}
