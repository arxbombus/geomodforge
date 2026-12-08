import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, open, stat } from "node:fs/promises";
import { join } from "node:path";
import { asarAlgorithm, asarMember, readWorker, sha256 } from "../release/binding-sources.ts";
import { sameFileSnapshot } from "../release/read-only-preflight.ts";
import { stagedWorkerName, workerEntryPath } from "../release/worker-entry.ts";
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
import { workerStagePayload } from "./worker-stage-payload.ts";

const payloadSha256 = "456428cf6d53f083bc9b0a03759dd34ee468d42913f6d5c7b5615084cb636434";
const blockSize = 4 * 1024 * 1024;

export async function stageLooseWorker(target: checkedTarget, stageDir: stageDirectory) {
  const { worker, workerSnapshot, profile } = target;
  const stagedPath = join(stageDir.path, stagedWorkerName);
  let operation = "open locked worker";
  let path = worker;
  const closeFailures: rawFileDiagnostic[] = [];
  async function close(handle: FileHandle, operation: string, path: string) {
    try {
      await handle.close();
    } catch (error) {
      closeFailures.push({ operation, path, cause: error });
    }
  }

  const changed = (message = "Locked worker snapshot changed.") => ({
    ...refusal("input-changed", worker, message),
    operation,
  });
  function sourceFailure(error: unknown) {
    const code = errorCode(error);
    return {
      ...refusal(
        code === "ENOENT" || code === "ENOTDIR" ? "input-changed" : "stage-failed",
        worker,
        detail(error),
      ),
      operation,
      cause: error,
    };
  }

  let source: Awaited<ReturnType<typeof open>>;
  try {
    source = await open(worker, "r");
  } catch (error) {
    return sourceFailure(error);
  }

  async function verifySource() {
    const candidate = join(target.gameRoot, profile.looseWorker.path);
    try {
      return (
        sameFileSnapshot(workerSnapshot, await source.stat({ bigint: true })) &&
        pathKey(await realpath(candidate)) === pathKey(worker) &&
        sameFileSnapshot(workerSnapshot, await stat(candidate, { bigint: true }))
      );
    } catch (error) {
      return sourceFailure(error);
    }
  }

  async function stage() {
    operation = "read locked worker";
    const opened = await source.stat({ bigint: true });
    const size = Number(opened.size);
    if (
      !opened.isFile() ||
      !Number.isSafeInteger(size) ||
      !sameFileSnapshot(workerSnapshot, opened)
    ) {
      return changed();
    }

    const original = await readWorker(source, size, profile);

    operation = "verify worker payload";
    const payload = workerStagePayload();
    checkValue(payloadSha256, sha256(payload), "worker payload hash");
    const separator = Buffer.from("\n");
    const payloadOffset = original.length + separator.length;
    const candidate = Buffer.concat([original, separator, payload]);
    const plan = {
      targetPath: worker,
      workerEntryPath,
      path: stagedPath,
      originalSizeBytes: profile.looseWorker.sizeBytes,
      originalSha256: profile.looseWorker.sha256,
      payloadOffset,
      payloadSizeBytes: payload.length,
      payloadSha256,
      sizeBytes: candidate.length,
      sha256: sha256(candidate),
    };

    operation = "recheck locked worker";
    path = worker;
    const checked = await verifySource();
    if (checked !== true) return checked || changed();
    operation = "create stage file";
    path = stagedPath;
    const writer = await stageDir.openStageFile(stagedWorkerName);
    operation = "write stage file";
    let written: BigIntStats;
    try {
      await writer.writeFile(candidate);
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
    let integrity: {
      algorithm: typeof asarAlgorithm.sha256;
      hash: string;
      blockSize: number;
      blocks: string[];
    };
    try {
      const before = await verifier.stat({ bigint: true });
      if (!before.isFile() || written.dev !== before.dev || written.ino !== before.ino) {
        throw new Error("Stage file identity changed.");
      }
      checkValue(plan.sizeBytes, Number(before.size), "staged worker length");
      const bytes = await verifier.readFile();
      checkValue(plan.sizeBytes, bytes.length, "staged worker length");
      checkValue(
        payloadSha256,
        sha256(bytes.subarray(payloadOffset, payloadOffset + payload.length)),
        "staged worker payload hash",
      );
      const hash = sha256(bytes);
      checkValue(plan.sha256, hash, "staged worker hash");
      const blocks = [];
      for (let offset = 0; offset < bytes.length; offset += blockSize) {
        blocks.push(sha256(bytes.subarray(offset, offset + blockSize)));
      }
      integrity = {
        [asarMember.algorithm]: asarAlgorithm.sha256,
        [asarMember.hash]: hash,
        [asarMember.blockSize]: blockSize,
        [asarMember.blocks]: blocks,
      };
      if (
        !sameFileSnapshot(before, await verifier.stat({ bigint: true })) ||
        !sameFileSnapshot(before, await lstat(stagedPath, { bigint: true }))
      ) {
        throw new Error("Stage changed during verification.");
      }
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
    operation = "recheck locked worker";
    path = worker;
    const rechecked = await verifySource();
    if (rechecked !== true) return rechecked || changed();
    return { ...plan, integrity, snapshot: written };
  }

  async function stageOutcome() {
    try {
      return await stage();
    } catch (error) {
      if (error instanceof StageDirectoryError) return error.toRefusal();
      if (operation === "read locked worker") {
        if (error instanceof InputMismatch) {
          return {
            ...changed(detail(error)),
            cause: error,
            expected: error.expected,
            observed: error.observed,
          };
        }
        const access = sourceFailure(error);
        if (access.reason === "input-changed") return access;
        const checked = await verifySource();
        if (checked === false) return { ...changed(), cause: error };
        if (checked !== true && checked.reason === "input-changed")
          return { ...checked, cause: error };
        return access;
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
      await close(source, "close locked worker", worker);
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
