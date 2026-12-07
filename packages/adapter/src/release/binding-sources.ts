import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { TextDecoder } from "node:util";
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

type AsarEntry = {
  files?: Record<string, AsarEntry>;
  size?: number;
  offset?: string;
  unpacked?: boolean;
  integrity?: { algorithm?: string; hash?: string; blockSize?: number; blocks?: string[] };
};

export function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function decode(bytes: Buffer): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function readRange(file: FileHandle, start: number, size: number): Promise<Buffer> {
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await file.read(bytes, offset, size - offset, start + offset);
    if (!bytesRead) throw new Error("truncated read");
    offset += bytesRead;
  }
  return bytes;
}

function entryAt(header: AsarEntry, path: string): AsarEntry {
  let entry: AsarEntry | undefined = header;
  for (const part of path.split("/")) {
    const files: Record<string, AsarEntry> | undefined = entry?.files;
    entry = files && Object.hasOwn(files, part) ? files[part] : undefined;
  }
  if (!entry || typeof entry !== "object") throw new Error(`missing ASAR entry ${path}`);
  return entry;
}

export async function readAsar(archive: FileHandle, size: number) {
  const prefix = await readRange(archive, 0, 16);
  const headerSize = prefix.readUInt32LE(4);
  const payloadSize = prefix.readUInt32LE(8);
  const jsonSize = prefix.readInt32LE(12);
  const dataStart = 8 + headerSize;
  if (
    prefix.readUInt32LE(0) !== 4 ||
    jsonSize <= 0 ||
    jsonSize > 16 * 1024 * 1024 ||
    payloadSize !== 4 + Math.ceil(jsonSize / 4) * 4 ||
    headerSize !== 4 + payloadSize ||
    dataStart > size
  )
    throw new Error("invalid ASAR header lengths");

  const json = await readRange(archive, 16, jsonSize);
  const header: AsarEntry = JSON.parse(decode(json));
  return {
    header,
    dataStart,
    entryAt: (path: string) => entryAt(header, path),
    headerDigest: sha256(json),
    checkWorker(size: number) {
      const worker = entryAt(header, workerEntryPath);
      if (worker.unpacked !== true || worker.size !== size) {
        throw new Error(`invalid unpacked ASAR entry ${workerEntryPath}`);
      }
    },
    async readPacked(path: string, maxSize: number) {
      const entry = entryAt(header, path);
      if (
        (entry.unpacked !== undefined && entry.unpacked !== false) ||
        typeof entry.offset !== "string" ||
        !/^\d+$/.test(entry.offset) ||
        typeof entry.size !== "number" ||
        !Number.isSafeInteger(entry.size) ||
        entry.size < 0 ||
        entry.size > maxSize
      )
        throw new Error(`invalid packed ASAR entry ${path}`);

      const start = dataStart + Number(entry.offset);
      const end = start + entry.size;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end > size) {
        throw new Error(`out-of-file ASAR entry ${path}`);
      }
      const bytes = await readRange(archive, start, entry.size);
      checkValue(
        "SHA256",
        entry.integrity?.algorithm ?? "",
        `ASAR integrity algorithm for ${path}`,
      );
      checkValue(entry.integrity?.hash ?? "", sha256(bytes), `ASAR integrity hash for ${path}`);
      return bytes;
    },
  };
}

export async function readPackedBindings(
  archive: Awaited<ReturnType<typeof readAsar>>,
  profile: releaseProfile,
) {
  checkValue(profile.asar.headerJsonSha256, archive.headerDigest, "ASAR header hash");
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
    return readPackedBindings(await readAsar(file, size), profile);
  });
  const worker = await readSource(gameRoot, profile.looseWorker.path, async (file) =>
    readWorker(file, (await file.stat()).size, profile),
  );
  sources.set(looseWorkerPath, worker);
  return sources;
}
