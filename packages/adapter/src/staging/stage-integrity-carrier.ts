import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, open, stat } from "node:fs/promises";
import { join } from "node:path";
import { readPe } from "../integrity/pe-integrity.ts";
import { readRange } from "../release/binding-sources.ts";
import { sameFileSnapshot } from "../release/read-only-preflight.ts";
import {
  checkValue,
  detail,
  errorCode,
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

const chunkSize = 1024 * 1024;
const digestLength = 64;

function isDigest(value: string) {
  return value.length === digestLength && !/[^0-9a-f]/.test(value);
}

async function writeAt(file: FileHandle, bytes: Buffer, position: number) {
  for (let offset = 0; offset < bytes.length; ) {
    const { bytesWritten } = await file.write(
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (!bytesWritten) throw new Error("Short stage write.");
    offset += bytesWritten;
  }
}

export async function stageIntegrityCarrier(
  target: checkedTarget,
  stageDir: stageDirectory,
  headerJsonSha256: string,
) {
  const { executable, executableSnapshot, profile } = target;
  const name = "integrity-carrier.exe";
  const stagedPath = join(stageDir.path, name);
  let operation = "validate staged header digest";
  let path = executable;
  const closeFailures: rawFileDiagnostic[] = [];

  async function close(handle: FileHandle, operation: string, path: string) {
    try {
      await handle.close();
    } catch (error) {
      closeFailures.push({ operation, path, cause: error });
    }
  }

  function sourceAccessFailure(error: unknown, operation: string) {
    const code = errorCode(error);
    const reason = code === "ENOENT" || code === "ENOTDIR" ? "input-changed" : "stage-failed";
    return {
      ...refusal(reason, executable, detail(error)),
      operation,
      cause: error,
    };
  }
  if (!isDigest(headerJsonSha256)) {
    return {
      ...refusal("stage-failed", executable, "Expected 64 lowercase ASCII hex bytes."),
      operation,
      observed: headerJsonSha256,
    };
  }

  operation = "open locked executable";
  let source: FileHandle;
  try {
    source = await open(executable, "r");
  } catch (error) {
    return sourceAccessFailure(error, operation);
  }

  async function inspectSource(operation = "inspect locked executable") {
    const candidate = join(target.gameRoot, profile.executable.path);
    try {
      const current = await source.stat({ bigint: true });
      if (
        !current.isFile() ||
        !sameFileSnapshot(executableSnapshot, current) ||
        pathKey(await realpath(candidate)) !== pathKey(executable) ||
        !sameFileSnapshot(executableSnapshot, await stat(candidate, { bigint: true }))
      ) {
        return {
          ...refusal("input-changed", executable, "Locked executable snapshot changed."),
          operation,
        };
      }
    } catch (error) {
      return sourceAccessFailure(error, operation);
    }
  }

  const original = profile.archiveIntegrity;
  const sizeBytes = profile.executable.sizeBytes;
  const replacement = Buffer.from(headerJsonSha256, "ascii");

  async function checkedPayload(file: FileHandle, value: string, headerDigest: string) {
    const pe = await readPe(file, sizeBytes);
    checkValue(profile.executable.peMachine, pe.machine, "PE machine");
    const payload = await pe.checkIntegrity({ ...original, value }, headerDigest);
    const prefix = Buffer.from(
      `[{"file":${JSON.stringify(original.archivePath)},"alg":${JSON.stringify(original.algorithm)},"value":"`,
    );
    const expected = Buffer.concat([prefix, Buffer.from(value), Buffer.from('"}]')]);
    if (!isDigest(value) || !payload.bytes.equals(expected)) {
      throw new Error("Unexpected raw archive integrity encoding.");
    }
    return { ...payload, digestOffset: payload.offset + prefix.length };
  }

  async function stage() {
    const opened = await inspectSource();
    if (opened) return opened;
    operation = "read locked executable";
    checkValue(sizeBytes, Number(executableSnapshot.size), "executable size");
    const originalPayload = await checkedPayload(
      source,
      original.value,
      profile.asar.headerJsonSha256,
    );
    const { digestOffset } = originalPayload;
    const beforeCopy = await inspectSource();
    if (beforeCopy) return beforeCopy;

    operation = "create stage file";
    path = stagedPath;
    const writer = await stageDir.openStageFile(name);
    const cleanHash = createHash("sha256");
    const plannedHash = createHash("sha256");
    let position = 0;
    let written: BigIntStats;
    try {
      while (position < sizeBytes) {
        operation = "read locked executable";
        path = executable;
        const bytes = await readRange(source, position, Math.min(chunkSize, sizeBytes - position));
        operation = "write stage file";
        path = stagedPath;
        await writeAt(writer, bytes, position);
        cleanHash.update(bytes);
        const start = Math.max(position, digestOffset);
        const end = Math.min(position + bytes.length, digestOffset + digestLength);
        if (start < end)
          replacement.copy(bytes, start - position, start - digestOffset, end - digestOffset);
        plannedHash.update(bytes);
        position += bytes.length;
      }
      const afterCopy = await inspectSource();
      if (afterCopy) return afterCopy;
      operation = "verify locked executable copy";
      path = executable;
      checkValue(sizeBytes, position, "executable copy length");
      checkValue(profile.executable.sha256, cleanHash.digest("hex"), "original executable hash");
      operation = "write stage file";
      path = stagedPath;
      await writeAt(writer, replacement, digestOffset);
      operation = "sync stage file";
      await writer.sync();
      operation = "stat stage file";
      written = await writer.stat({ bigint: true });
    } finally {
      await close(writer, "close stage writer", stagedPath);
    }
    const writerCloseFailure = closeFailures.shift();
    if (writerCloseFailure) {
      return {
        ...refusal("stage-failed", stagedPath, detail(writerCloseFailure.cause)),
        cause: writerCloseFailure.cause,
        operation: writerCloseFailure.operation,
      };
    }

    operation = "verify stage file";
    await stageDir.verifyDirectory();
    const verifier = await open(stagedPath, "r");
    async function verifyStageSnapshot() {
      if (
        !sameFileSnapshot(written, await verifier.stat({ bigint: true })) ||
        !sameFileSnapshot(written, await lstat(stagedPath, { bigint: true })) ||
        pathKey(await realpath(stagedPath)) !== pathKey(stagedPath)
      ) {
        throw new Error("Stage file is redirected or its snapshot changed.");
      }
    }
    const sha256 = plannedHash.digest("hex");
    try {
      await verifyStageSnapshot();
      checkValue(sizeBytes, Number(written.size), "staged executable size");
      const payload = await checkedPayload(verifier, headerJsonSha256, headerJsonSha256);
      checkValue(originalPayload.offset, payload.offset, "integrity payload offset");
      checkValue(originalPayload.bytes.length, payload.bytes.length, "integrity payload length");
      checkValue(digestOffset, payload.digestOffset, "integrity digest offset");
      const hash = createHash("sha256");
      for (let position = 0; position < sizeBytes; position += chunkSize) {
        hash.update(await readRange(verifier, position, Math.min(chunkSize, sizeBytes - position)));
      }
      checkValue(sha256, hash.digest("hex"), "staged executable hash");
      await verifyStageSnapshot();
    } finally {
      await close(verifier, "close stage verifier", stagedPath);
    }
    const verifierCloseFailure = closeFailures.shift();
    if (verifierCloseFailure) {
      return {
        ...refusal("stage-failed", stagedPath, detail(verifierCloseFailure.cause)),
        ...verifierCloseFailure,
      };
    }

    await stageDir.verifyDirectory();
    const finalSource = await inspectSource("recheck locked executable");
    if (finalSource) return finalSource;
    return { path: stagedPath, sizeBytes, sha256, headerJsonSha256, snapshot: written };
  }

  async function stageOutcome() {
    try {
      return await stage();
    } catch (error) {
      if (error instanceof StageDirectoryError) return error.toRefusal();
      if (path === executable) {
        if (error instanceof InputMismatch) {
          return {
            ...refusal("input-changed", path, detail(error)),
            operation,
            cause: error,
            expected: error.expected,
            observed: error.observed,
          };
        }
        const access = sourceAccessFailure(error, operation);
        if (access.reason === "input-changed") return access;
        const changed = await inspectSource(operation);
        if (changed?.reason === "input-changed") return { ...changed, cause: error };
      }
      return {
        ...refusal("stage-failed", path, detail(error)),
        operation,
        cause: error instanceof StageFileError ? error.cause : error,
        ...(error instanceof InputMismatch
          ? { expected: error.expected, observed: error.observed }
          : {}),
      };
    } finally {
      await close(source, "close locked executable", executable);
    }
  }

  const outcome = await stageOutcome();
  const [firstCloseFailure, ...secondary] = closeFailures;
  if (!firstCloseFailure) return outcome;
  if ("status" in outcome) return { ...outcome, closeFailures };
  return {
    ...refusal("stage-failed", firstCloseFailure.path, detail(firstCloseFailure.cause)),
    operation: firstCloseFailure.operation,
    cause: firstCloseFailure.cause,
    ...(secondary.length ? { closeFailures: secondary } : {}),
  };
}
