import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { TextDecoder } from "node:util";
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
  integrity?: { algorithm?: string; hash?: string };
};

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function readRange(file: FileHandle, start: number, size: number): Promise<Buffer> {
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

async function readSource<T>(path: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    throw new Error(
      `Read error for ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
}

export async function readBindingSources(gameRoot: string, profile: releaseProfile) {
  const sources = new Map<BindingSource["path"], Buffer>();
  await readSource(profile.asar.path, async () => {
    const archive = await open(join(gameRoot, profile.asar.path), "r");
    try {
      const { size } = await archive.stat();
      if (size !== profile.asar.sizeBytes) throw new Error("ASAR size mismatch");

      const prefix = await readRange(archive, 0, 16);
      const headerSize = prefix.readUInt32LE(4);
      const payloadSize = prefix.readUInt32LE(8);
      const jsonSize = prefix.readInt32LE(12);
      const dataStart = 8 + headerSize;
      if (
        prefix.readUInt32LE(0) !== 4 ||
        jsonSize <= 0 ||
        payloadSize !== 4 + Math.ceil(jsonSize / 4) * 4 ||
        headerSize !== 4 + payloadSize ||
        dataStart > size
      )
        throw new Error("invalid ASAR header lengths");

      const json = await readRange(archive, 16, jsonSize);
      if (sha256(json) !== profile.asar.headerJsonSha256)
        throw new Error("ASAR header hash mismatch");
      const header: AsarEntry = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
      for (const path of packedPaths) {
        const entry = entryAt(header, path);
        if (
          (entry.unpacked !== undefined && entry.unpacked !== false) ||
          typeof entry.offset !== "string" ||
          !/^\d+$/.test(entry.offset) ||
          typeof entry.size !== "number" ||
          !Number.isSafeInteger(entry.size) ||
          entry.size < 0
        )
          throw new Error(`invalid packed ASAR entry ${path}`);

        const start = dataStart + Number(entry.offset);
        const end = start + entry.size;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end > size) {
          throw new Error(`out-of-file ASAR entry ${path}`);
        }
        const bytes = await readRange(archive, start, entry.size);
        if (entry.integrity?.algorithm !== "SHA256" || sha256(bytes) !== entry.integrity.hash) {
          throw new Error(`ASAR integrity mismatch for ${path}`);
        }
        sources.set(path, bytes);
      }

      const worker = entryAt(header, workerEntryPath);
      if (worker.unpacked !== true || worker.size !== profile.looseWorker.sizeBytes) {
        throw new Error(`invalid unpacked ASAR entry ${workerEntryPath}`);
      }
    } finally {
      await archive.close();
    }
  });

  const { path, sizeBytes, sha256: workerHash } = profile.looseWorker;
  const bytes = await readSource(path, async () => {
    const worker = await open(join(gameRoot, path), "r");
    try {
      if ((await worker.stat()).size !== sizeBytes) throw new Error("loose worker size mismatch");
      const contents = await readRange(worker, 0, sizeBytes);
      if (sha256(contents) !== workerHash) throw new Error("loose worker hash mismatch");
      return contents;
    } finally {
      await worker.close();
    }
  });
  sources.set(looseWorkerPath, bytes);
  return sources;
}
