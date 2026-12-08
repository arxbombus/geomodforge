import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, open, rename, statfs } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import geomodforge from "../../../../package.json" with { type: "json" };
import { syncJournalDirectory } from "../platform/directory-sync.ts";
import { stageSignedBundle } from "../platform/macos/stage-signed-bundle.ts";
import { artifactNames, installRoles, type role, rolePin } from "../release/install-roles.ts";
import { sameFileSnapshot } from "../release/read-only-preflight.ts";
import {
  detail,
  errorCode,
  InputChanged,
  type rawFileDiagnostic,
  refusal,
} from "../shared/install-errors.ts";
import { stageIntegrityCarrier } from "../staging/stage-integrity-carrier.ts";
import { stageLooseWorker } from "../staging/stage-loose-worker.ts";
import { stagePackedArchive } from "../staging/stage-packed-archive.ts";
import {
  type checkedTarget,
  StageDirectoryError,
  StageFileError,
  type stageDirectory,
  withStageDirectory,
} from "./install-transaction.ts";
import { pathKey, realpath } from "./installer-lock.ts";

export type fingerprint = { sizeBytes: number; sha256: string; mode?: number };
export type inventoryEntry = { path: string; canonical: string; snapshot: BigIntStats };

const chunkSize = 1024 * 1024;

type member = {
  original: inventoryEntry;
  staged: inventoryEntry;
  old: fingerprint;
  new: fingerprint;
};
type prepared = Extract<
  Awaited<ReturnType<ReturnType<typeof prepareJournal>>>,
  { record: unknown }
>;

export function prepareInstallTransaction(target: checkedTarget) {
  return withStageDirectory(
    target,
    async (directory, retain) => {
      const result = await prepareJournal(target)(directory, retain);
      if ("status" in result) return result;
      const { record, journalPath, directorySyncLimitations } = result;
      return { record, journalPath, directorySyncLimitations };
    },
    "transaction",
  );
}

export function withPreparedInstallTransaction<T>(
  target: checkedTarget,
  usePrepared: (prepared: prepared, directory: stageDirectory) => Promise<T>,
) {
  return withStageDirectory(
    target,
    async (directory, retain) => {
      const result = await prepareJournal(target)(directory, retain);
      return "status" in result ? result : usePrepared(result, directory);
    },
    "transaction",
  );
}

function prepareJournal(target: checkedTarget) {
  return async (directory: stageDirectory, retain: () => void) => {
    const journalPath = join(directory.path, "journal.json");
    const temporaryPath = join(directory.path, "journal.json.tmp");

    const relativePath = (path: string) => relative(target.gameRoot, path).replaceAll("\\", "/");
    let published = false;
    let operation = "verify transaction directory";
    let path = directory.path;
    const closeFailures: rawFileDiagnostic[] = [];
    const directorySyncLimitations: { path: string; code: string }[] = [];

    async function using<T>(file: FileHandle, use: () => Promise<T>): Promise<T> {
      const filePath = path;
      const outcome = await use().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      try {
        await file.close();
      } catch (error) {
        const failure = {
          operation: "close file",
          path: filePath,
          cause: error,
        };
        if ("value" in outcome) {
          operation = failure.operation;
          path = filePath;
          throw error;
        }
        closeFailures.push(failure);
      }
      if ("error" in outcome) throw outcome.error;
      return outcome.value;
    }

    async function verify(entry: inventoryEntry, file?: FileHandle) {
      operation = "verify file snapshot";
      path = entry.path;
      try {
        if (
          pathKey(await realpath(path)) !== pathKey(entry.canonical) ||
          !sameFileSnapshot(entry.snapshot, await lstat(entry.canonical, { bigint: true })) ||
          (file && !sameFileSnapshot(entry.snapshot, await file.stat({ bigint: true })))
        ) {
          throw new InputChanged("File path or snapshot changed.");
        }
      } catch (error) {
        if (missing(error)) throw new InputChanged(detail(error), { cause: error });
        throw error;
      }
    }

    async function openVerified(entry: inventoryEntry) {
      await verify(entry);
      operation = "open verified file";
      try {
        return await open(entry.canonical, "r");
      } catch (error) {
        if (missing(error)) throw new InputChanged(detail(error), { cause: error });
        throw error;
      }
    }

    async function absent(candidate: string) {
      operation = "verify reserved path absence";
      path = candidate;
      await directory.verifyDirectory();
      try {
        await lstat(candidate);
      } catch (error) {
        if (errorCode(error) === "ENOENT") {
          await directory.verifyDirectory();
          return;
        }
        throw error;
      }
      throw new InputChanged("Reserved transaction path already exists.");
    }

    async function syncDirectory(candidate: string) {
      path = candidate;
      operation = "open directory for sync";
      const file = await open(candidate, "r");
      await using(file, async () => {
        operation = "sync directory";
        const code = await syncJournalDirectory(file);
        if (code) directorySyncLimitations.push({ path: candidate, code });
      });
    }

    async function verifyHash(
      file: FileHandle,
      expected: fingerprint,
      output?: FileHandle,
      outputPath?: string,
    ) {
      const sourcePath = path;
      return hashFile(
        expected,
        async (buffer, length, position) => {
          operation = "read verified file";
          path = sourcePath;
          try {
            return await file.read(buffer, 0, length, position);
          } catch (error) {
            if (output && missing(error)) throw new InputChanged(detail(error), { cause: error });
            throw error;
          }
        },
        output && outputPath
          ? async (bytes, position) => {
              operation = "write backup";
              path = outputPath;
              for (let offset = 0; offset < bytes.length; ) {
                const { bytesWritten } = await output.write(
                  bytes,
                  offset,
                  bytes.length - offset,
                  position + offset,
                );
                if (!bytesWritten) throw new Error("Short backup write.");
                offset += bytesWritten;
              }
            }
          : undefined,
      );
    }

    async function backup(original: inventoryEntry, expected: fingerprint, name: string) {
      const backupPath = join(directory.path, name);
      const source = await openVerified(original);
      const snapshot = await using(source, async () => {
        await verify(original, source);
        operation = "create backup";
        path = backupPath;
        const output = await directory.openStageFile(name);
        return using(output, async () => {
          path = original.path;
          const matches = await verifyHash(source, expected, output, backupPath);
          await verify(original, source);
          if (!matches) throw new InputChanged("Original bytes differ from the release profile.");
          path = backupPath;
          operation = "sync backup";
          if (expected.mode !== undefined) await output.chmod(expected.mode);
          await output.sync();
          operation = "inspect backup";
          return output.stat({ bigint: true });
        });
      });
      const entry = { path: backupPath, canonical: backupPath, snapshot };
      const verifier = await openVerified(entry);
      await using(verifier, async () => {
        await verify(entry, verifier);
        if (!(await verifyHash(verifier, expected)))
          throw new InputChanged("Backup bytes changed.");
        await verify(entry, verifier);
      });
      return entry;
    }

    try {
      const worker = await stageLooseWorker(target, directory);
      if ("status" in worker) return worker;
      const asar = await stagePackedArchive(target, directory, worker);
      if ("status" in asar) return asar;
      const { profile } = target;
      const stages = new Map<role, fingerprint & { path: string; snapshot: BigIntStats }>([
        ["worker", worker],
        ["asar", asar],
      ]);
      if (profile.bundle) {
        operation = "prepare signed bundle";
        path = join(target.gameRoot, profile.bundle.path);
        for (const [role, staged] of await stageSignedBundle(
          target,
          directory,
          profile.bundle,
          worker.path,
          asar.path,
          asar.headerJsonSha256,
        ))
          stages.set(role, staged);
      } else {
        const executable = await stageIntegrityCarrier(target, directory, asar.headerJsonSha256);
        if ("status" in executable) return executable;
        stages.set("executable", executable);
      }
      const files = [];
      for (const role of installRoles(profile)) {
        const pin = rolePin(profile, role);
        const checked = target.roleSnapshots?.get(role);
        let staged = stages.get(role);
        const snapshot =
          checked ??
          {
            executable: target.executableSnapshot,
            asar: target.asarSnapshot,
            worker: target.workerSnapshot,
            plist: undefined,
            seal: undefined,
          }[role];
        if (!pin || !staged || !snapshot) throw new InputChanged("Incomplete stage inventory.");
        const canonical =
          {
            executable: target.executable,
            asar: target.asar,
            worker: target.worker,
            plist: undefined,
            seal: undefined,
          }[role] ?? join(target.gameRoot, pin.path);
        const mode = profile.bundle ? Number(snapshot.mode & 0o7777n) : undefined;
        if (mode !== undefined) {
          const handle = await open(staged.path, "r+");
          try {
            await handle.chmod(mode);
            await handle.sync();
            staged = { ...staged, snapshot: await handle.stat({ bigint: true }), mode };
          } finally {
            await handle.close();
          }
        }
        files.push([
          role,
          { ...pin, ...(mode === undefined ? {} : { mode }) },
          canonical,
          snapshot,
          staged,
          artifactNames(profile, role)[1],
        ] as const);
      }
      const inventory: inventoryEntry[] = [];
      const record = {
        schemaVersion: 1,
        transactionId: basename(directory.path),
        gameRoot: {
          path: target.gameRoot,
          dev: String(target.rootSnapshot.dev),
          ino: String(target.rootSnapshot.ino),
        },
        state: "prepared" as const,
        adapter: profile.adapter,
        gameVersion: profile.gameVersion,
        steamBuildId: profile.steam.buildId,
        runtimeVersion: geomodforge.version,
        headerJsonSha256: asar.headerJsonSha256,
        targets: files.map(([role, old, , , staged, name]) => ({
          role,
          targetPath: relativePath(join(target.gameRoot, old.path)),
          stagePath: relativePath(staged.path),
          backupPath: relativePath(join(directory.path, name)),
          old: {
            sizeBytes: old.sizeBytes,
            sha256: old.sha256,
            ...(old.mode === undefined ? {} : { mode: old.mode }),
          },
          new: {
            sizeBytes: staged.sizeBytes,
            sha256: staged.sha256,
            ...(staged.mode === undefined ? {} : { mode: staged.mode }),
          },
        })),
      };
      const json = JSON.stringify(record);
      operation = "check backup and journal space";
      path = target.gameRoot;
      const space = await statfs(path, { bigint: true });
      const required = files.reduce(
        (size, [, old]) => size + BigInt(old.sizeBytes),
        BigInt(Buffer.byteLength(json)),
      );
      if (space.bavail * space.bsize < required) {
        return {
          ...refusal("insufficient-space", path, "Insufficient space for backups and journal."),
          operation,
        };
      }
      const inventoryByRole: Partial<Record<role, member>> = {};
      for (const [role, expected, canonical, snapshot, staged, name] of files) {
        const original = { path: join(target.gameRoot, expected.path), canonical, snapshot };
        const stagedEntry = { ...staged, canonical: staged.path };
        inventoryByRole[role] = { original, staged: stagedEntry, old: expected, new: staged };
        inventory.push(original, stagedEntry, await backup(original, expected, name));
      }

      await directory.verifyDirectory();
      await syncDirectory(target.gameRoot);
      await syncDirectory(directory.path);
      operation = "create journal temporary file";
      path = temporaryPath;
      const writer = await directory.openStageFile("journal.json.tmp");
      const snapshot = await using(writer, async () => {
        operation = "write journal";
        await writer.writeFile(json, "utf8");
        operation = "sync journal";
        await writer.sync();
        operation = "inspect journal";
        return writer.stat({ bigint: true });
      });
      for (const entry of inventory) await verify(entry);
      await verify({ path: temporaryPath, canonical: temporaryPath, snapshot });

      await absent(journalPath);
      path = journalPath;
      operation = "publish journal";
      await rename(temporaryPath, journalPath);
      retain();
      published = true;

      await directory.verifyDirectory();
      path = journalPath;
      operation = "verify renamed journal identity";
      let renamed: BigIntStats;
      try {
        renamed = await lstat(journalPath, { bigint: true });
      } catch (error) {
        if (missing(error)) throw new InputChanged(detail(error), { cause: error });
        throw error;
      }
      if (!renamed.isFile() || renamed.dev !== snapshot.dev || renamed.ino !== snapshot.ino) {
        throw new InputChanged("Published journal identity changed.");
      }
      const journal = { path: journalPath, canonical: journalPath, snapshot: renamed };
      await verify(journal);
      await syncDirectory(directory.path);
      const reader = await openVerified(journal);
      await using(reader, async () => {
        await verify(journal, reader);
        operation = "read published journal";
        if ((await reader.readFile("utf8")) !== json)
          throw new InputChanged("Published journal bytes changed.");
        await verify(journal, reader);
      });
      return {
        record,
        journalPath,
        directorySyncLimitations,
        inventory: inventoryByRole,
        journal: {
          ...journal,
          sizeBytes: Buffer.byteLength(json),
          sha256: createHash("sha256").update(json).digest("hex"),
        },
      };
    } catch (error) {
      return {
        ...(error instanceof StageDirectoryError
          ? error.toRefusal()
          : {
              ...refusal(
                error instanceof InputChanged ? "input-changed" : "stage-failed",
                path,
                detail(error),
              ),
              operation,
              cause:
                error instanceof InputChanged || error instanceof StageFileError
                  ? (error.cause ?? error)
                  : error,
            }),
        ...(published ? { journalPath } : {}),
        ...(closeFailures.length ? { closeFailures } : {}),
      };
    }
  };
}

function missing(error: unknown) {
  return errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR";
}

export async function hashFile(
  expected: fingerprint,
  read: (buffer: Buffer, length: number, position: number) => Promise<{ bytesRead: number }>,
  copy?: (bytes: Buffer, position: number) => Promise<void>,
) {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(chunkSize);
  let position = 0;
  while (position < expected.sizeBytes) {
    const { bytesRead } = await read(
      buffer,
      Math.min(buffer.length, expected.sizeBytes - position),
      position,
    );
    if (bytesRead === 0) break;
    const bytes = buffer.subarray(0, bytesRead);
    hash.update(bytes);
    if (copy) await copy(bytes, position);
    position += bytesRead;
  }
  if (position !== expected.sizeBytes) return false;
  const { bytesRead: extra } = await read(buffer, 1, position);
  return extra === 0 && hash.digest("hex") === expected.sha256;
}
