import { createHash } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { isBackupComponent } from "@geomodforge/contracts";
import { InputChanged } from "../../model/errors.js";

export function sameSnapshot(before: BigIntStats, after: BigIntStats): boolean {
  return (
    before.dev === after.dev &&
    before.nlink === after.nlink &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mode === after.mode &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs
  );
}

export async function canonicalPath(input: string): Promise<string> {
  if (input.split(sep).some(isBackupComponent)) {
    throw new Error("Backup paths are outside the installer scope.");
  }
  const path = resolve(input);
  if (path !== (await realpath(path))) throw new Error("Redirected input path.");
  return path;
}

export async function snapshot(path: string, directory = false) {
  await canonicalPath(path);
  const info = await lstat(path, { bigint: true });
  if (directory ? !info.isDirectory() : !info.isFile()) {
    throw new Error(directory ? "Expected a directory." : "Expected a regular file.");
  }
  return info;
}

export async function verifySnapshot(path: string, before: BigIntStats) {
  const after = await snapshot(path, before.isDirectory()).catch((cause: unknown) => {
    throw new InputChanged(path, cause);
  });
  if (!sameSnapshot(before, after)) throw new InputChanged(path);
}

export async function observeFile<T>(
  path: string,
  read: (file: Awaited<ReturnType<typeof open>>, size: number) => Promise<T>,
) {
  const before = await snapshot(path);
  if (before.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Input exceeds size limit.");
  await using file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  const verify = async () => {
    if (!sameSnapshot(before, await file.stat({ bigint: true }))) {
      throw new InputChanged(path);
    }
    await verifySnapshot(path, before);
  };
  await verify();
  const value = await read(file, Number(before.size));
  await verify();
  return { value, snapshot: before, mode: Number(before.mode & 0o7777n) };
}

export async function digest(file: Awaited<ReturnType<typeof open>>, sizeBytes: number) {
  const hash = createHash("sha256");
  if (sizeBytes) {
    for await (const chunk of file.createReadStream({
      start: 0,
      end: sizeBytes - 1,
      autoClose: false,
      highWaterMark: 1024 * 1024,
    }))
      hash.update(chunk);
  }
  return { sizeBytes, sha256: hash.digest("hex") };
}
