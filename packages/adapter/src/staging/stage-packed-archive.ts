import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  bindingCatalog,
  matchBindings,
  packedPaths,
  workerEntryPath,
} from "../release/binding-catalog.ts";
import { readAsar, readPackedBindings, sha256 } from "../release/binding-sources.ts";
import { sameFileSnapshot } from "../release/read-only-preflight.ts";
import {
  checkValue,
  detail,
  InputMismatch,
  type rawFileDiagnostic,
  refusal,
} from "../shared/install-errors.ts";
import {
  type checkedTarget,
  StageDirectoryError,
  StageFileError,
  type stageDirectory,
} from "../transaction/install-transaction.ts";
import { pathKey, realpath } from "../transaction/installer-lock.ts";

const edits = [
  ["main-game-window", "/* geomodkit-stage-main */"],
  ["preload-desktop", "/* geomodkit-stage-preload */"],
  ["renderer-shell", "/* geomodkit-stage-renderer */"],
] as const;
const selectedBindings = edits.map(([name]) => {
  const binding = bindingCatalog.find((entry) => entry.name === name);
  if (!binding) throw new Error(`Missing staging binding ${name}`);
  return binding;
});
const chunkSize = 1024 * 1024;

function blockHashes(bytes: Buffer, blockSize: number) {
  const blocks = [];
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    blocks.push(sha256(bytes.subarray(offset, offset + blockSize)));
  }
  return blocks;
}

function frameHeader(json: Buffer) {
  const aligned = Math.ceil(json.length / 4) * 4;
  const frame = Buffer.alloc(16 + aligned);
  frame.writeUInt32LE(4, 0);
  frame.writeUInt32LE(8 + aligned, 4);
  frame.writeUInt32LE(4 + aligned, 8);
  frame.writeUInt32LE(json.length, 12);
  json.copy(frame, 16);
  return frame;
}

export async function stagePackedArchive(
  target: checkedTarget,
  stageDir: stageDirectory,
  worker?: {
    sizeBytes: number;
    integrity: { algorithm: "SHA256"; hash: string; blockSize: number; blocks: string[] };
  },
) {
  const stagedPath = join(stageDir.path, "app.asar");
  const { asar, asarSnapshot, profile } = target;
  let operation = "open locked archive";
  let path = asar;
  const missing = (error: unknown) =>
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR");
  const failed = (error: unknown, reason: "input-changed" | "stage-failed" = "stage-failed") => ({
    ...refusal(reason, path, detail(error)),
    operation,
    cause: error instanceof StageFileError ? error.cause : error,
  });
  const closeFailures: rawFileDiagnostic[] = [];
  async function close(handle: Awaited<ReturnType<typeof open>>, operation: string, path: string) {
    try {
      await handle.close();
    } catch (cause) {
      closeFailures.push({ operation, path, cause });
    }
  }
  let source: Awaited<ReturnType<typeof open>>;
  try {
    source = await open(asar, "r");
  } catch (error) {
    return failed(error, missing(error) ? "input-changed" : "stage-failed");
  }

  async function sourceUnchanged(checkPath = false) {
    const candidate = join(target.gameRoot, profile.asar.path);
    return (
      sameFileSnapshot(asarSnapshot, await source.stat({ bigint: true })) &&
      (!checkPath ||
        (pathKey(await realpath(candidate)) === pathKey(asar) &&
          sameFileSnapshot(asarSnapshot, await stat(candidate, { bigint: true }))))
    );
  }

  function changed() {
    return { ...refusal("input-changed", asar, "Locked archive snapshot changed."), operation };
  }

  async function stage() {
    operation = "stat locked archive";
    if (!(await sourceUnchanged())) return changed();
    operation = "read locked archive";
    const size = Number(asarSnapshot.size);
    checkValue(profile.asar.sizeBytes, size, "ASAR size");
    const archive = await readAsar(source, size, profile.asar.headerJsonSha256);
    const sources = await readPackedBindings(archive, profile);
    const matches = matchBindings(sources, selectedBindings);
    if (!matches.ok) return { ...changed(), detail: "Selected binding cardinality changed." };

    const editor = archive.copyHeader();
    let offset = size - archive.dataStart;
    const replacements = new Map<string, Buffer>();
    for (const [index, [, payload]] of edits.entries()) {
      const entryPath = packedPaths[index];
      const range = matches.inventory[index];
      if (!entryPath || !range) return changed();
      const locked = target.preflight.bindings.find((binding) => binding.name === range.name);
      const bytes = sources.get(entryPath);
      if (
        !bytes ||
        range.source.path !== entryPath ||
        locked?.source.path !== entryPath ||
        locked.source.kind !== range.source.kind ||
        locked.startByte !== range.startByte ||
        locked.endByte !== range.endByte
      ) {
        return { ...changed(), detail: `Locked binding range changed for ${entryPath}` };
      }
      const entry = editor.entryAt(entryPath);
      const blockSize = entry.integrity?.blockSize;
      if (blockSize === undefined || !Number.isSafeInteger(blockSize) || blockSize <= 0) {
        throw new Error(`Invalid original block size for ${entryPath}`);
      }
      const replacement = Buffer.concat([
        bytes.subarray(0, range.startByte),
        Buffer.from(payload, "utf8"),
        bytes.subarray(range.startByte),
      ]);
      entry.offset = String(offset);
      entry.size = replacement.length;
      entry.integrity = {
        ...entry.integrity,
        algorithm: "SHA256",
        hash: sha256(replacement),
        blockSize,
        blocks: blockHashes(replacement, blockSize),
      };
      offset += replacement.length;
      replacements.set(entryPath, replacement);
    }

    if (worker) {
      const entry = editor.entryAt(workerEntryPath);
      if (entry.unpacked !== true || entry.offset !== undefined || entry.files) {
        throw new Error("Expected an unpacked worker file.");
      }
      entry.size = worker.sizeBytes;
      entry.integrity = worker.integrity;
    }
    const json = Buffer.from(JSON.stringify(editor.header), "utf8");
    const frame = frameHeader(json);
    const sizeBytes = frame.length + offset;
    if (!Number.isSafeInteger(sizeBytes)) throw new Error("Invalid staged archive length.");
    operation = "recheck locked archive";
    if (!(await sourceUnchanged(true))) return changed();
    operation = "create stage file";
    path = stagedPath;
    const output = await stageDir.openStageFile("app.asar");
    operation = "write stage file";
    const written = createHash("sha256");
    let position = 0;
    let outputIdentity: BigIntStats;
    async function write(bytes: Buffer) {
      for (let from = 0; from < bytes.length; ) {
        const { bytesWritten } = await output.write(
          bytes,
          from,
          Math.min(bytes.length - from, chunkSize),
          position,
        );
        if (!bytesWritten) throw new Error("Short stage write.");
        from += bytesWritten;
        position += bytesWritten;
      }
      written.update(bytes);
    }
    try {
      await write(frame);
      if (archive.dataStart < size) {
        operation = "read locked archive";
        path = asar;
        for await (const chunk of source.createReadStream({
          start: archive.dataStart,
          end: size - 1,
          autoClose: false,
          highWaterMark: chunkSize,
        })) {
          operation = "write stage file";
          path = stagedPath;
          await write(chunk);
          operation = "read locked archive";
          path = asar;
        }
      }
      operation = "recheck locked archive";
      path = asar;
      if (!(await sourceUnchanged())) return changed();
      operation = "write stage file";
      path = stagedPath;
      for (const replacement of replacements.values()) await write(replacement);
      checkValue(sizeBytes, position, "stage write length");

      operation = "sync stage file";
      await output.sync();
      operation = "stat stage file";
      outputIdentity = await output.stat({ bigint: true });
    } finally {
      await close(output, "close stage file", stagedPath);
    }
    const writerFailure = closeFailures.shift();
    if (writerFailure)
      return {
        ...refusal("stage-failed", writerFailure.path, detail(writerFailure.cause)),
        ...writerFailure,
      };
    operation = "verify stage file";
    await stageDir.verifyDirectory();
    const verified = await open(stagedPath, "r");
    try {
      if (!sameFileSnapshot(outputIdentity, await verified.stat({ bigint: true }))) {
        throw new Error("Stage identity or contents changed.");
      }
      checkValue(sizeBytes, Number(outputIdentity.size), "stage file length");
      const result = await readAsar(verified, sizeBytes);
      checkValue(sha256(json), result.headerDigest, "stage header hash");
      if (worker) {
        const entry = result.entryAt(workerEntryPath);
        checkValue(worker.sizeBytes, entry.size ?? -1, "worker size");
        checkValue(
          JSON.stringify(worker.integrity),
          JSON.stringify(entry.integrity),
          "worker integrity",
        );
        if (entry.unpacked !== true || entry.offset !== undefined || entry.files) {
          throw new Error("Invalid staged worker entry.");
        }
      }
      for (const [entryPath, expected] of replacements) {
        const bytes = await result.readPacked(entryPath, expected.length);
        if (!bytes.equals(expected)) throw new Error(`Staged script changed for ${entryPath}`);
        const metadata = result.entryAt(entryPath).integrity;
        if (
          !metadata?.blockSize ||
          JSON.stringify(metadata.blocks) !== JSON.stringify(blockHashes(bytes, metadata.blockSize))
        ) {
          throw new Error(`Staged block hashes disagree for ${entryPath}`);
        }
      }
      const digest = createHash("sha256");
      for await (const chunk of verified.createReadStream({
        start: 0,
        autoClose: false,
        highWaterMark: chunkSize,
      })) {
        digest.update(chunk);
      }
      const sha256Written = written.digest("hex");
      checkValue(sha256Written, digest.digest("hex"), "stage archive hash");
      if (
        !sameFileSnapshot(outputIdentity, await verified.stat({ bigint: true })) ||
        !sameFileSnapshot(outputIdentity, await stat(stagedPath, { bigint: true }))
      ) {
        throw new Error("Stage changed during verification.");
      }
      operation = "recheck locked archive";
      path = asar;
      if (!(await sourceUnchanged(true))) return changed();
      await stageDir.verifyDirectory();
      return {
        path: stagedPath,
        sizeBytes,
        sha256: sha256Written,
        headerJsonSha256: result.headerDigest,
        snapshot: outputIdentity,
      };
    } finally {
      await close(verified, "close verified stage file", stagedPath);
    }
  }
  const result = await stage()
    .catch((error: unknown) =>
      error instanceof StageDirectoryError
        ? error.toRefusal()
        : failed(
            error,
            path === asar && (missing(error) || error instanceof InputMismatch)
              ? "input-changed"
              : "stage-failed",
          ),
    )
    .finally(() => close(source, "close locked archive", asar));
  if ("status" in result) {
    return closeFailures.length ? { ...result, closeFailures } : result;
  }
  const [first, ...secondary] = closeFailures;
  return first
    ? {
        ...refusal("stage-failed", first.path, detail(first.cause)),
        ...first,
        ...(secondary.length ? { closeFailures: secondary } : {}),
      }
    : result;
}
