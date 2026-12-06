import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { join } from "node:path";
import { bindingCatalog, matchBindings, packedPaths, workerEntryPath } from "./binding-catalog.ts";
import { checkValue, readAsar, readPackedBindings, sha256 } from "./binding-sources.ts";
import {
  type checkedTarget,
  StageDirectoryError,
  type stageDirectory,
} from "./install-transaction.ts";
import { detail, pathKey, realpath, refusal } from "./installer-lock.ts";
import { sameFileSnapshot } from "./read-only-preflight.ts";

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
  let operation = "read locked archive";
  let path = asar;
  let source: Awaited<ReturnType<typeof open>>;
  try {
    source = await open(asar, "r");
  } catch (error) {
    return { ...refusal("input-changed", asar, detail(error)), operation };
  }

  async function sourceUnchanged(checkPath = false) {
    try {
      const candidate = join(target.gameRoot, profile.asar.path);
      return (
        sameFileSnapshot(asarSnapshot, await source.stat({ bigint: true })) &&
        (!checkPath ||
          (pathKey(await realpath(candidate)) === pathKey(asar) &&
            sameFileSnapshot(asarSnapshot, await stat(candidate, { bigint: true }))))
      );
    } catch {
      return false;
    }
  }

  function changed() {
    return { ...refusal("input-changed", asar, "Locked archive snapshot changed."), operation };
  }

  try {
    if (!(await sourceUnchanged())) return changed();
    const size = Number(asarSnapshot.size);
    checkValue(profile.asar.sizeBytes, size, "ASAR size");
    const archive = await readAsar(source, size);
    const sources = await readPackedBindings(archive, profile);
    const matches = matchBindings(sources, selectedBindings);
    if (!matches.ok) return { ...changed(), detail: "Selected binding cardinality changed." };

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
      const entry = archive.entryAt(entryPath);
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
      const entry = archive.entryAt(workerEntryPath);
      if (entry.unpacked !== true || entry.offset !== undefined || entry.files) {
        throw new Error("Expected an unpacked worker file.");
      }
      entry.size = worker.sizeBytes;
      entry.integrity = worker.integrity;
    }
    const json = Buffer.from(JSON.stringify(archive.header), "utf8");
    const frame = frameHeader(json);
    const sizeBytes = frame.length + offset;
    if (!Number.isSafeInteger(sizeBytes)) throw new Error("Invalid staged archive length.");
    if (!(await sourceUnchanged(true))) return changed();
    operation = "create stage file";
    path = stagedPath;
    const output = await stageDir.openStageFile("app.asar");
    operation = "write stage file";
    const written = createHash("sha256");
    let position = 0;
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
    await write(frame);
    if (archive.dataStart < size) {
      for await (const chunk of source.createReadStream({
        start: archive.dataStart,
        end: size - 1,
        autoClose: false,
        highWaterMark: chunkSize,
      })) {
        await write(chunk);
      }
    }
    if (!(await sourceUnchanged())) return changed();
    for (const replacement of replacements.values()) await write(replacement);
    checkValue(sizeBytes, position, "stage write length");

    operation = "sync stage file";
    await output.sync();
    operation = "close stage file";
    const outputIdentity = await output.stat({ bigint: true });
    await output.close();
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
      await verified.close();
    }
  } catch (error) {
    if (error instanceof StageDirectoryError) return error.toRefusal();
    if (!(await sourceUnchanged(true))) return changed();
    return { ...refusal("stage-failed", path, detail(error)), operation };
  } finally {
    await source.close();
  }
}
