import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, open, stat } from "node:fs/promises";
import { join } from "node:path";
import { bindingCatalog, looseWorkerPath, workerEntryPath } from "../release/binding-catalog.ts";
import { readWorker, sha256 } from "../release/binding-sources.ts";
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
import { workerStagePayload } from "./worker-stage-payload.ts";

const payloadSha256 = "f382e6924e320c1ebef2590cadc6e9e0685768bf11ea36ff72375cf8110f53b6";
const blockSize = 4 * 1024 * 1024;
const bindingName = "worker-campaign-boot";

export async function stageLooseWorker(target: checkedTarget, stageDir: stageDirectory) {
  const { worker, workerSnapshot, profile } = target;
  const name = "simulation-worker.bundle.js";
  const stagedPath = join(stageDir.path, name);
  const ranges = target.preflight.bindings.filter((entry) => entry.name === bindingName);
  const range = ranges[0];
  const binding = bindingCatalog.find((entry) => entry.name === bindingName);
  if (
    ranges.length !== 1 ||
    !binding ||
    !range ||
    range.source.kind !== "loose" ||
    range.source.path !== looseWorkerPath ||
    (!profile.bundle && profile.looseWorker.path !== looseWorkerPath)
  ) {
    return {
      ...refusal("binding-cardinality", worker, "Expected one loose worker boot binding."),
      binding: bindingName,
      expected: 1,
      observed: ranges.length,
    };
  }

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

  const { startByte, endByte } = range;
  const literal = Buffer.from(binding.literal, "utf8");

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

    if (
      !Number.isSafeInteger(startByte) ||
      !Number.isSafeInteger(endByte) ||
      startByte < 0 ||
      endByte > original.length ||
      endByte - startByte !== literal.length ||
      !original.subarray(startByte, endByte).equals(literal)
    ) {
      return changed("Locked worker boot binding range changed.");
    }

    operation = "verify worker payload";
    const payload = workerStagePayload();
    checkValue(payloadSha256, sha256(payload), "worker payload hash");
    const candidate = Buffer.concat([
      original.subarray(0, startByte),
      payload,
      original.subarray(startByte),
    ]);
    const plan = {
      targetPath: worker,
      workerEntryPath,
      path: stagedPath,
      originalSizeBytes: profile.looseWorker.sizeBytes,
      originalSha256: profile.looseWorker.sha256,
      payloadOffset: startByte,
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
    const writer = await stageDir.openStageFile(name);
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
    let integrity: { algorithm: "SHA256"; hash: string; blockSize: number; blocks: string[] };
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
        sha256(bytes.subarray(startByte, startByte + payload.length)),
        "staged worker payload hash",
      );
      const hash = sha256(bytes);
      checkValue(plan.sha256, hash, "staged worker hash");
      const blocks = [];
      for (let offset = 0; offset < bytes.length; offset += blockSize) {
        blocks.push(sha256(bytes.subarray(offset, offset + blockSize)));
      }
      integrity = { algorithm: "SHA256", hash, blockSize, blocks };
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
