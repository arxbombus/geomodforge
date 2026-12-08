import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import {
  AsarMemberError,
  asarAlgorithm,
  asarMember,
  decode,
  readAsar as readArchive,
  readCheckedPacked,
  readRange,
} from "@geomodforge/asar-source";
import { checkValue } from "../shared/install-errors.ts";
import type { releaseProfile } from "./release-profile.ts";
import { workerEntryPath } from "./worker-entry.ts";

export function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export { AsarMemberError, asarAlgorithm, asarMember, decode, readRange };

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
      if (worker[asarMember.unpacked] !== true || worker[asarMember.size] !== size) {
        throw new Error(`invalid unpacked ASAR entry ${workerEntryPath}`);
      }
    },
    async readPacked(path: string, maxSize: number) {
      return readCheckedPacked(archive, path, maxSize, checkValue);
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

export async function readWorker(worker: FileHandle, size: number, profile: releaseProfile) {
  checkValue(profile.looseWorker.sizeBytes, size, "loose worker size");
  const contents = await readRange(worker, 0, size);
  checkValue(profile.looseWorker.sha256, sha256(contents), "loose worker hash");
  return contents;
}
