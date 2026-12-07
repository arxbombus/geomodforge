import { createHash } from "node:crypto";
import { type BigIntStats, realpath as nativeRealpath } from "node:fs";
import { lstat, mkdir, open, readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import { promisify } from "node:util";

export const realpath = promisify(nativeRealpath.native);

export function pathKey(path: string) {
  const normalized = normalize(path);
  if (process.platform !== "win32") return normalized;
  return normalized
    .replace(/^\\\\\?\\UNC\\/i, "\\\\")
    .replace(/^\\\\\?\\/, "")
    .toLowerCase();
}

export function refusal<R extends string>(reason: R, path: string, detail: string) {
  return { status: "refused" as const, reason, path, detail };
}

export function detail(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code;
}

async function contention(path: string) {
  try {
    const { pid } = JSON.parse(await readFile(path, "utf8"));
    if (Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff) process.kill(pid, 0);
  } catch (error) {
    if (errorCode(error) === "ESRCH") {
      return refusal("target-lock-stale", path, "Remove this lock after all installers stop.");
    }
  }
  return refusal("target-locked", path, "An installer lock already exists.");
}

export class OwnedFileChanged extends Error {}

export async function verifyOwnedFile(path: string, identity: BigIntStats | undefined) {
  const current = await lstat(path, { bigint: true });
  if (!identity || current.dev !== identity.dev || current.ino !== identity.ino) {
    throw new OwnedFileChanged("File identity changed or could not be verified.");
  }
}

export async function unlinkOwnedFile(path: string, identity: BigIntStats | undefined) {
  await verifyOwnedFile(path, identity);
  await unlink(path);
}

export async function withInstallerLock<T>(
  root: string,
  useLock: () => Promise<T>,
  directory?: string,
  tempBase = tmpdir(),
) {
  const lockDirectory = directory ?? join(tempBase, "geomodkit-installer-locks");
  const name = `${createHash("sha256").update(pathKey(root)).digest("hex")}.lock`;
  let path = join(lockDirectory, name);
  try {
    const expected =
      directory === undefined
        ? join(await realpath(tempBase), "geomodkit-installer-locks")
        : undefined;
    await mkdir(lockDirectory, { recursive: true });
    const resolved = await realpath(lockDirectory);
    if (expected && pathKey(resolved) !== pathKey(expected)) {
      return refusal("lock-unavailable", path, "Default lock directory is redirected.");
    }
    path = join(resolved, name);
  } catch (error) {
    return refusal("lock-unavailable", path, detail(error));
  }
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, "wx");
  } catch (error) {
    return errorCode(error) === "EEXIST"
      ? contention(path)
      : refusal("lock-unavailable", path, detail(error));
  }

  let identity: BigIntStats | undefined;
  let outcome: { value: T | ReturnType<typeof refusal<"lock-unavailable">> } | { error: unknown } =
    { error: undefined };
  const cleanup: string[] = [];
  try {
    try {
      identity = await handle.stat({ bigint: true });
      await handle.writeFile(JSON.stringify({ pid: process.pid, root }));
    } catch (error) {
      outcome = { value: refusal("lock-unavailable", path, detail(error)) };
    }
    if ("error" in outcome) outcome = { value: await useLock() };
  } catch (error) {
    outcome = { error };
  } finally {
    try {
      await handle.close();
    } catch (error) {
      cleanup.push(detail(error));
    }
    try {
      await unlinkOwnedFile(path, identity);
    } catch (error) {
      cleanup.push(detail(error));
    }
  }
  if (cleanup.length) {
    return { ...refusal("lock-release-failed", path, cleanup.join("\n")), outcome };
  }
  if ("value" in outcome) return outcome.value;
  throw outcome.error;
}
