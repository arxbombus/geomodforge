import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import {
  AsarMemberError,
  decode,
  readAsar as readArchive,
  readRange,
} from "@geoplanetical-modkit/asar-source";
import {
  ContextualError,
  checkValue,
  detail,
  type rawFileDiagnostic,
} from "../shared/install-errors.ts";
import { settle } from "../shared/settle.ts";
import {
  type BindingSource,
  looseWorkerPath,
  packedPaths,
  workerEntryPath,
} from "./binding-catalog.ts";
import type { releaseProfile } from "./release-profile.ts";

export function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export { AsarMemberError, decode, readRange };

function checkHeaderPin(expected: string, observed: string) {
  checkValue(expected, observed, "ASAR header hash");
}

export async function readAsar(file: FileHandle, size: number, headerPin?: string) {
  if (size < 16) throw new Error("truncated read");
  const archive = await readArchive(file, size).catch((cause: unknown) => {
    if (headerPin !== undefined && cause instanceof AsarMemberError) {
      checkHeaderPin(headerPin, cause.headerDigest);
    }
    throw cause;
  });
  return {
    ...archive,
    checkWorker(size: number) {
      const worker = archive.entryAt(workerEntryPath);
      if (worker.unpacked !== true || worker.size !== size) {
        throw new Error(`invalid unpacked ASAR entry ${workerEntryPath}`);
      }
    },
    async readPacked(path: string, maxSize: number) {
      const bytes = await archive.readPacked(path, maxSize);
      const { integrity } = archive.entryAt(path);
      checkValue("SHA256", integrity?.algorithm ?? "", `ASAR integrity algorithm for ${path}`);
      checkValue(integrity?.hash ?? "", sha256(bytes), `ASAR integrity hash for ${path}`);
      return bytes;
    },
  };
}

export function verifyArchiveIdentity(
  archive: Awaited<ReturnType<typeof readAsar>>,
  profile: releaseProfile,
) {
  checkHeaderPin(profile.asar.headerJsonSha256, archive.headerDigest);
  archive.checkWorker(profile.looseWorker.sizeBytes);
}

export async function readPackedBindings(
  archive: Awaited<ReturnType<typeof readAsar>>,
  profile: releaseProfile,
) {
  checkHeaderPin(profile.asar.headerJsonSha256, archive.headerDigest);
  const sources = new Map<BindingSource["path"], Buffer>();
  for (const path of packedPaths) {
    sources.set(path, await archive.readPacked(path, 128 * 1024 * 1024));
  }
  archive.checkWorker(profile.looseWorker.sizeBytes);
  return sources;
}

export async function readWorker(worker: FileHandle, size: number, profile: releaseProfile) {
  checkValue(profile.looseWorker.sizeBytes, size, "loose worker size");
  const contents = await readRange(worker, 0, size);
  checkValue(profile.looseWorker.sha256, sha256(contents), "loose worker hash");
  return contents;
}

async function readSource<T>(
  root: string,
  path: string,
  read: (file: FileHandle) => Promise<T>,
): Promise<T> {
  const joinedPath = join(root, path);
  function readError(
    operation: "open" | "read" | "close",
    cause: unknown,
    secondary?: readonly rawFileDiagnostic[],
  ) {
    return new ContextualError(
      operation,
      joinedPath,
      `Read error for ${path}: ${detail(cause)}`,
      cause,
      secondary,
    );
  }

  let file: FileHandle;
  try {
    file = await open(joinedPath, "r");
  } catch (cause) {
    throw readError("open", cause);
  }

  const { outcome, failures } = await settle(
    () => read(file),
    [{ operation: "close", path: joinedPath, run: () => file.close() }],
  );
  const closeFailure = failures[0];
  if (closeFailure) {
    const { cause } = closeFailure;
    const secondary =
      "error" in outcome ? [{ operation: "read", path: joinedPath, cause: outcome.error }] : [];
    throw readError("close", cause, secondary);
  }
  if ("value" in outcome) return outcome.value;
  throw readError("read", outcome.error);
}

export async function readBindingSources(gameRoot: string, profile: releaseProfile) {
  const sources = await readSource(gameRoot, profile.asar.path, async (file) => {
    const { size } = await file.stat();
    checkValue(profile.asar.sizeBytes, size, "ASAR size");
    return readPackedBindings(await readAsar(file, size, profile.asar.headerJsonSha256), profile);
  });
  const worker = await readSource(gameRoot, profile.looseWorker.path, async (file) =>
    readWorker(file, (await file.stat()).size, profile),
  );
  sources.set(looseWorkerPath, worker);
  return sources;
}
