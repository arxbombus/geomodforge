import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdtemp, open, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { macBuild, macRolePaths, type pristineRole } from "@geomodforge/contracts";
import { FileFailure } from "../model/errors.js";
import type { observedRole, stagedFile } from "../model/observation.js";
import type { journalMember, journalScope } from "../model/records.js";
import { artifactNames, durable } from "./records.js";
import { journalBytes, receiptBytes } from "./wire.js";

type verification = {
  inspect(path: string): Promise<observedRole>;
  beforeRename(): Promise<void>;
  verifyInput(path: string): Promise<void>;
  renamed(path: string, source: string): Promise<void>;
  verifySignature(): Promise<void>;
  protect(path: string): void;
  syncDirectory(path: string): Promise<void>;
};

function requireMatch(actual: observedRole, expected: observedRole, path: string) {
  if (
    actual.sha256 !== expected.sha256 ||
    actual.sizeBytes !== expected.sizeBytes ||
    actual.mode !== expected.mode
  )
    throw new Error(`Unexpected fingerprint: ${path}`);
}

export async function withLock<T>(root: string, run: () => Promise<T>) {
  const path = join(root, ".geomodforge-installer.lock");
  await using handle = await open(path, "wx", 0o600);
  const selected = await handle.stat({ bigint: true });
  let primary: unknown;
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid }));
    await handle.sync();
    return await run();
  } catch (error) {
    primary = error;
    throw error;
  } finally {
    try {
      const current = await lstat(path, { bigint: true });
      if (current.ino !== selected.ino || current.dev !== selected.dev)
        // biome-ignore lint/correctness/noUnsafeFinally: Caught below and combined with the primary failure.
        throw new Error("Installer lock identity changed.");
      await unlink(path);
    } catch (cleanup) {
      // biome-ignore lint/correctness/noUnsafeFinally: Retain both operation and cleanup failures.
      throw primary ? new SuppressedError(cleanup, primary, "Lock cleanup failed.") : cleanup;
    }
  }
}

async function copyVerified(
  source: string,
  output: string,
  expected: observedRole,
  verify: verification,
) {
  await verify.verifyInput(source);
  await copyFile(source, output, constants.COPYFILE_EXCL);
  {
    await using handle = await open(output, "r+");
    await handle.chmod(expected.mode);
    await handle.sync();
  }
  requireMatch(await verify.inspect(output), expected, output);
  await verify.verifyInput(source);
}

async function absent(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new Error(`Transaction artifact already exists: ${path}`);
}

async function guardDirectory(path: string) {
  const selected = await lstat(path, { bigint: true });
  if (!selected.isDirectory()) throw new Error(`Invalid transaction directory: ${path}`);
  return async () => {
    const current = await lstat(path, { bigint: true });
    if (!current.isDirectory() || current.ino !== selected.ino || current.dev !== selected.dev)
      throw new Error(`Transaction directory changed: ${path}`);
  };
}

async function writeRecord(path: string, bytes: Buffer) {
  await using handle = await open(path, "wx", 0o600);
  await handle.writeFile(bytes);
  await handle.sync();
}

export async function publish(
  scope: journalScope,
  originals: ReadonlyMap<pristineRole, observedRole>,
  runtimeVersion: string,
  stage: (
    directory: string,
  ) => Promise<{ header: string; fingerprints: ReadonlyMap<pristineRole, stagedFile> }>,
  verify: verification,
) {
  const root = scope.gameRoot.path;
  const directory = await mkdtemp(join(root, durable.prefix));
  const transactionId = basename(directory);
  const checkDirectory = await guardDirectory(directory);
  let prepared = false;
  let primary: unknown;
  try {
    const { header: headerJsonSha256, fingerprints } = await stage(directory);
    const targets: journalMember[] = [];
    for (const [key, [stageName, backupName]] of Object.entries(artifactNames)) {
      const role = key as pristineRole;
      const targetPath = join(scope.bundleName, macRolePaths[role]);
      const old = originals.get(role);
      if (!old) throw new Error(`Original role is missing: ${role}`);
      const staged = join(directory, stageName);
      const backup = join(directory, backupName);
      const expected = fingerprints.get(role);
      if (!expected || expected.path !== staged)
        throw new Error(`Missing signed staging proof: ${staged}`);
      const next = await verify.inspect(staged);
      requireMatch(next, expected, staged);
      {
        await using handle = await open(staged, "r");
        await handle.sync();
      }
      await copyVerified(join(root, targetPath), backup, old, verify);
      verify.protect(backup);
      targets.push({
        role,
        targetPath,
        stagePath: relative(root, staged),
        backupPath: relative(root, backup),
        old,
        new: next,
      });
    }
    await verify.syncDirectory(root);
    const journal = journalBytes({
      schemaVersion: durable.schemaVersion,
      transactionId,
      gameRoot: scope.gameRoot,
      state: durable.prepared,
      adapter: durable.adapter,
      gameVersion: macBuild.gameVersion,
      steamBuildId: macBuild.store.buildId,
      runtimeVersion,
      headerJsonSha256,
      targets: [...targets].reverse(),
    });
    const pendingJournal = join(directory, `${durable.journal}.tmp`);
    const journalPath = join(directory, durable.journal);
    const receiptPath = join(directory, durable.receipt);
    const restoringPath = join(directory, durable.restoring);
    const archivePath = join(directory, durable.archive);
    const journalHash = createHash("sha256").update(journal).digest("hex");
    await writeRecord(pendingJournal, journal);
    if ((await verify.inspect(pendingJournal)).sha256 !== journalHash)
      throw new Error("Prepared journal bytes disagree.");
    await verify.beforeRename();
    await checkDirectory();
    await verify.verifyInput(pendingJournal);
    await absent(journalPath);
    await rename(pendingJournal, journalPath);
    prepared = true;
    if ((await verify.inspect(journalPath)).sha256 !== journalHash)
      throw new Error("Published journal bytes disagree.");
    verify.protect(journalPath);
    const authorizeWrite = async () => {
      await verify.beforeRename();
      await checkDirectory();
      await absent(archivePath);
      await absent(receiptPath);
      await absent(restoringPath);
    };
    await verify.syncDirectory(directory);
    for (const { targetPath, stagePath } of targets) {
      const target = join(root, targetPath);
      const staged = join(root, stagePath);
      await authorizeWrite();
      await verify.verifyInput(staged);
      await rename(staged, target);
      await verify.renamed(target, staged);
      await verify.syncDirectory(dirname(target));
    }
    for (const { targetPath, new: expected } of targets) {
      const path = join(root, targetPath);
      requireMatch(await verify.inspect(path), expected, path);
    }
    await verify.verifySignature();
    const pendingReceipt = join(directory, `${durable.receipt}.tmp`);
    const receipt = receiptBytes(
      durable.schemaVersion,
      durable.committed,
      transactionId,
      journalHash,
    );
    await writeRecord(pendingReceipt, receipt);
    if (
      (await verify.inspect(pendingReceipt)).sha256 !==
      createHash("sha256").update(receipt).digest("hex")
    )
      throw new Error("Receipt bytes disagree.");
    await authorizeWrite();
    await verify.verifyInput(pendingReceipt);
    await rename(pendingReceipt, receiptPath);
    await verify.syncDirectory(directory);
  } catch (error) {
    primary = error;
    throw error;
  } finally {
    if (!prepared) {
      try {
        await checkDirectory();
        await rm(directory, { recursive: true });
      } catch (cleanup) {
        // biome-ignore lint/correctness/noUnsafeFinally: Retain both operation and cleanup failures.
        throw primary
          ? new SuppressedError(
              new FileFailure(directory, cleanup),
              primary,
              "Stage cleanup failed.",
            )
          : new FileFailure(directory, cleanup);
      }
    }
  }
}

export async function recover(
  root: string,
  directory: string,
  members: readonly journalMember[],
  roles: ReadonlyMap<pristineRole, observedRole>,
  committed: boolean,
  restoring: boolean,
  expectedJournalHash: string | undefined,
  expectedReceiptHash: string | undefined,
  verify: verification,
) {
  const checkDirectory = await guardDirectory(directory);
  const journalPath = join(directory, durable.journal);
  const receiptPath = join(directory, durable.receipt);
  const restoringPath = join(directory, durable.restoring);
  const archivePath = join(directory, durable.archive);
  if ((await verify.inspect(journalPath)).sha256 !== expectedJournalHash)
    throw new Error("Active journal bytes changed after observation.");
  verify.protect(journalPath);
  const checkReceipt = async (path: string) => {
    if ((await verify.inspect(path)).sha256 !== expectedReceiptHash)
      throw new Error("Receipt bytes changed after observation.");
  };
  if (committed) {
    await checkReceipt(receiptPath);
    await verify.beforeRename();
    await checkDirectory();
    await absent(restoringPath);
    await verify.verifyInput(receiptPath);
    await rename(receiptPath, restoringPath);
  }
  if (committed || restoring) {
    await checkReceipt(restoringPath);
    verify.protect(restoringPath);
    await verify.syncDirectory(directory);
  }
  const authorizeWrite = async () => {
    await verify.beforeRename();
    await checkDirectory();
    await absent(archivePath);
    await absent(receiptPath);
    if (!(committed || restoring)) await absent(restoringPath);
  };
  for (const { role, old, backupPath, targetPath } of [...members].reverse()) {
    if (roles.get(role)?.sha256 === old.sha256 && roles.get(role)?.mode === old.mode) continue;
    const target = join(root, targetPath);
    await checkDirectory();
    const scratch = await mkdtemp(join(directory, "restore-"));
    const checkScratch = await guardDirectory(scratch);
    const temporary = join(scratch, "original");
    let primary: unknown;
    try {
      await copyVerified(join(root, backupPath), temporary, old, verify);
      await authorizeWrite();
      await verify.verifyInput(temporary);
      await rename(temporary, target);
      await verify.renamed(target, temporary);
      await verify.syncDirectory(dirname(target));
    } catch (error) {
      primary = error;
      throw error;
    } finally {
      try {
        await checkScratch();
        await rm(scratch, { recursive: true });
      } catch (cleanup) {
        // biome-ignore lint/correctness/noUnsafeFinally: Retain both operation and cleanup failures.
        throw primary ? new SuppressedError(cleanup, primary, "Restore cleanup failed.") : cleanup;
      }
    }
  }
  for (const { targetPath, old } of members) {
    const path = join(root, targetPath);
    requireMatch(await verify.inspect(path), old, path);
  }
  await verify.verifySignature();
  // A prior attempt may have renamed a role before its directory sync failed.
  for (const parent of new Set(members.map(({ targetPath }) => dirname(join(root, targetPath)))))
    await verify.syncDirectory(parent);
  await authorizeWrite();
  await rename(journalPath, archivePath);
  await verify.syncDirectory(directory);
}
