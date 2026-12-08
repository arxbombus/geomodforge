import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  asarAlgorithm,
  asarMember,
  readAsar,
  readCheckedPacked,
  readRange,
} from "@geomodforge/asar-source";
import {
  asarBasename,
  bindingSource,
  macMember,
  macRolePaths,
  macUnpackedPrefix,
  macWorkerBasename,
  pristineRole,
  type releaseImage,
} from "@geomodforge/contracts";
import { FileFailure, InputChanged } from "../model/errors.js";
import type { selectedFile, stagedFile } from "../model/observation.js";
import { applyGuards } from "./guards.js";

const chunkSize = 1024 * 1024;
const memberLimit = 128 * chunkSize;

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function integrity(bytes: Buffer, blockSize: number) {
  if (!Number.isSafeInteger(blockSize) || blockSize <= 0)
    throw new Error("Invalid ASAR block size.");
  const blocks = [];
  for (let from = 0; from < bytes.length; from += blockSize) {
    blocks.push(sha256(bytes.subarray(from, from + blockSize)));
  }
  return {
    [asarMember.algorithm]: asarAlgorithm.sha256,
    [asarMember.hash]: sha256(bytes),
    [asarMember.blockSize]: blockSize,
    [asarMember.blocks]: blocks,
  };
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

function check(expected: string, observed: string, label: string) {
  if (expected !== observed) throw new Error(`${label} disagrees.`);
}

async function verifyOpened(file: Awaited<ReturnType<typeof open>>, selected: selectedFile) {
  const { path, dev, ino, size, mode, mtimeNs, ctimeNs } = selected;
  if ((await realpath(path)) !== path) throw new Error(`Redirected stage input: ${path}`);
  for (const actual of [await file.stat({ bigint: true }), await lstat(path, { bigint: true })]) {
    if (
      !actual.isFile() ||
      actual.dev !== dev ||
      actual.ino !== ino ||
      actual.size !== size ||
      actual.mode !== mode ||
      actual.mtimeNs !== mtimeNs ||
      actual.ctimeNs !== ctimeNs
    ) {
      throw new InputChanged(path);
    }
  }
}

async function writeAll(file: Awaited<ReturnType<typeof open>>, bytes: Buffer) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await file.write(bytes, offset, bytes.length - offset);
    if (!bytesWritten) throw new Error("Short stage write.");
    offset += bytesWritten;
  }
}

async function writeStageFile(
  path: string,
  mode: number,
  role: typeof pristineRole.worker | typeof pristineRole.asar,
  write: (file: Awaited<ReturnType<typeof open>>) => Promise<void>,
) {
  try {
    await using file = await open(path, "wx", mode);
    await write(file);
    await file.chmod(mode);
    await file.sync();
  } catch (error) {
    throw new FileFailure(path, error, role);
  }
}

function permissions(file: selectedFile) {
  return Number(file.mode & 0o7777n);
}

async function verifyUnpacked(
  archive: Awaited<ReturnType<typeof readAsar>>,
  member: string,
  bytes: Buffer,
) {
  const entry = archive.entryAt(member);
  if (
    entry[asarMember.unpacked] !== true ||
    entry[asarMember.offset] !== undefined ||
    entry[asarMember.files] ||
    entry[asarMember.size] !== bytes.length
  ) {
    throw new Error(`Invalid unpacked entry: ${member}`);
  }
  const blockSize = entry[asarMember.integrity]?.[asarMember.blockSize];
  if (!blockSize) throw new Error(`Unpacked entry lacks integrity: ${member}`);
  const observed = integrity(bytes, blockSize);
  if (!matchesIntegrity(entry[asarMember.integrity], observed)) {
    throw new Error(`Unpacked entry integrity disagrees: ${member}`);
  }
  return blockSize;
}

function matchesIntegrity(
  recorded: ReturnType<
    Awaited<ReturnType<typeof readAsar>>["entryAt"]
  >[typeof asarMember.integrity],
  expected: ReturnType<typeof integrity>,
) {
  return (
    recorded?.[asarMember.algorithm] === expected[asarMember.algorithm] &&
    recorded[asarMember.hash] === expected[asarMember.hash] &&
    recorded[asarMember.blockSize] === expected[asarMember.blockSize] &&
    JSON.stringify(recorded[asarMember.blocks]) === JSON.stringify(expected[asarMember.blocks])
  );
}

export async function buildStage(
  image: releaseImage,
  bundle: string,
  directory: string,
  selected: { asar: selectedFile; worker: selectedFile },
  readHelper: (path: string, size: number) => Promise<Buffer>,
) {
  const asarRole = image.roles.find((row) => row.role === pristineRole.asar);
  const workerRole = image.roles.find((row) => row.role === pristineRole.worker);
  if (!asarRole || !workerRole) throw new Error("Image omits a staged role.");
  await using archiveInput = await open(selected.asar.path, "r");
  await using workerInput = await open(selected.worker.path, "r");
  await verifyOpened(archiveInput, selected.asar);
  await verifyOpened(workerInput, selected.worker);
  const archiveSize = Number(selected.asar.size);
  const archive = await readAsar(archiveInput, archiveSize);
  check(asarRole.headerSha256, archive.headerDigest, "Original archive header");
  const workerSize = Number(selected.worker.size);
  const originalWorker = await readRange(workerInput, 0, workerSize);
  const workerPin = image.identity.bindings.build.pristine.worker;
  if (workerSize !== workerPin.sizeBytes) throw new Error("Original worker size disagrees.");
  check(workerPin.sha256, sha256(originalWorker), "Original worker hash");
  const workerBlockSize = await verifyUnpacked(archive, macMember.worker, originalWorker);
  for (const helper of image.helpers) {
    const member = helper.path.slice(macUnpackedPrefix.length);
    const bytes = await readHelper(join(bundle, helper.path), helper.fingerprint.sizeBytes);
    if (bytes.length !== helper.fingerprint.sizeBytes)
      throw new Error(`Helper size disagrees: ${helper.path}`);
    check(helper.fingerprint.sha256, sha256(bytes), `Helper hash for ${helper.path}`);
    await verifyUnpacked(archive, member, bytes);
  }

  const workerContents = applyGuards(originalWorker, workerRole.guards, {
    kind: bindingSource.looseWorker,
    path: macRolePaths.worker,
  });
  const workerIntegrity = integrity(workerContents, workerBlockSize);
  const workerPath = join(directory, macWorkerBasename);
  const workerMode = permissions(selected.worker);
  await writeStageFile(workerPath, workerMode, pristineRole.worker, (file) =>
    writeAll(file, workerContents),
  );
  const checkedWorker = await readHelper(workerPath, workerContents.length);
  if (!checkedWorker.equals(workerContents)) throw new Error("Staged worker bytes disagree.");
  const worker: stagedFile = {
    path: workerPath,
    mode: workerMode,
    sizeBytes: workerContents.length,
    sha256: workerIntegrity.hash,
  };

  const editor = archive.copyHeader();
  const workerEntry = editor.entryAt(macMember.worker);
  workerEntry[asarMember.size] = worker.sizeBytes;
  workerEntry[asarMember.integrity] = workerIntegrity;
  const replacements = new Map<string, Buffer>();
  let offset = archiveSize - archive.dataStart;
  for (const { member, guards } of asarRole.members) {
    const bytes = await readCheckedPacked(archive, member, memberLimit, check);
    const entry = editor.entryAt(member);
    const blockSize = entry[asarMember.integrity]?.[asarMember.blockSize];
    if (!blockSize || !matchesIntegrity(entry[asarMember.integrity], integrity(bytes, blockSize))) {
      throw new Error(`Original packed member integrity disagrees: ${member}`);
    }
    const replacement = applyGuards(bytes, guards, { kind: bindingSource.packed, path: member });
    if (bytes.equals(replacement)) continue;
    entry[asarMember.offset] = String(offset);
    entry[asarMember.size] = replacement.length;
    entry[asarMember.integrity] = integrity(replacement, blockSize);
    replacements.set(member, replacement);
    offset += replacement.length;
  }

  const json = Buffer.from(JSON.stringify(editor.header), "utf8");
  const frame = frameHeader(json);
  const asarPath = join(directory, asarBasename);
  const asarMode = permissions(selected.asar);
  const outputHash = createHash("sha256");
  const originalHash = createHash("sha256");
  const originalFrame = await readRange(archiveInput, 0, archive.dataStart);
  originalHash.update(originalFrame);
  const asarPin = image.identity.bindings.build.pristine.asar;
  if (archiveSize !== asarPin.sizeBytes) throw new Error("Original archive size disagrees.");
  await writeStageFile(asarPath, asarMode, pristineRole.asar, async (output) => {
    async function write(bytes: Buffer) {
      await writeAll(output, bytes);
      outputHash.update(bytes);
    }
    await write(frame);
    for await (const bytes of archiveInput.createReadStream({
      start: archive.dataStart,
      end: archiveSize - 1,
      autoClose: false,
      highWaterMark: chunkSize,
    })) {
      originalHash.update(bytes);
      await write(bytes);
    }
    check(asarPin.sha256, originalHash.digest("hex"), "Original archive hash");
    for (const bytes of replacements.values()) await write(bytes);
  });
  const archiveHash = outputHash.digest("hex");
  const asarSize = frame.length + offset;
  const header = sha256(json);
  await using verified = await open(asarPath, "r");
  const before = await verified.stat({ bigint: true });
  if (before.size !== BigInt(asarSize)) throw new Error("Staged archive size disagrees.");
  const reopened = await readAsar(verified, asarSize);
  check(header, reopened.headerDigest, "Staged header hash");
  await verifyUnpacked(reopened, macMember.worker, checkedWorker);
  for (const [member, expected] of replacements) {
    if (!(await readCheckedPacked(reopened, member, expected.length, check)).equals(expected)) {
      throw new Error(`Staged packed member bytes disagree: ${member}`);
    }
  }
  const verifiedHash = createHash("sha256");
  for await (const bytes of verified.createReadStream({
    start: 0,
    autoClose: false,
    highWaterMark: chunkSize,
  })) {
    verifiedHash.update(bytes);
  }
  check(archiveHash, verifiedHash.digest("hex"), "Staged archive hash");
  await verifyOpened(verified, { ...before, path: asarPath });
  await verifyOpened(archiveInput, selected.asar);
  await verifyOpened(workerInput, selected.worker);
  const asar: stagedFile = {
    path: asarPath,
    mode: asarMode,
    sizeBytes: asarSize,
    sha256: archiveHash,
  };
  return { header, asar, worker };
}
