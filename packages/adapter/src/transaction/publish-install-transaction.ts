import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, open, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { syncJournalDirectory } from "../platform/directory-sync.ts";
import { checkCodeSignature } from "../platform/macos/code-signature.ts";
import { installRoles, type role } from "../release/install-roles.ts";
import { sameFileSnapshot } from "../release/read-only-preflight.ts";
import {
  detail,
  errorCode,
  type fileDiagnostic,
  InputChanged,
  refusal,
} from "../shared/install-errors.ts";
import {
  type inputs,
  isRequiredPathDrift,
  type options,
  StageDirectoryError,
  StageFileError,
  withInstallTarget,
} from "./install-transaction.ts";
import { pathKey, realpath, unlinkOwnedFile } from "./installer-lock.ts";
import { beforeRecoveryLock, sameIdentity } from "./read-install-transaction.ts";
import { reconcileInstallTransaction } from "./reconcile-install-transaction.ts";
import {
  type fingerprint,
  hashFile,
  type inventoryEntry,
  withPreparedInstallTransaction,
} from "./rollback-journal.ts";

export function publishInstallTransaction(inputs: inputs, options?: options) {
  return withInstallTarget(
    inputs,
    (target, inspectGameState) =>
      withPreparedInstallTransaction(target, async (prepared, directory) => {
        const { record, journal, journalPath, inventory, directorySyncLimitations } = prepared;
        const receiptPath = join(directory.path, "receipt.json");
        const temporaryPath = join(directory.path, "receipt.json.tmp");
        const closeFailures: fileDiagnostic[] = [];
        const warnings: fileDiagnostic[] = [];
        const parents = new Map<string, BigIntStats>();
        let path = journalPath;
        let operation = "verify publish inventory";
        const roles = installRoles(target.profile, true);
        let activeRole: role | undefined;
        let tempIdentity: BigIntStats | undefined;
        let receiptRefusal: Awaited<ReturnType<typeof inspectGameState>>;

        async function using<T>(file: FileHandle, use: () => Promise<T>) {
          const filePath = path;
          const outcome = await use().then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          );
          try {
            await file.close();
          } catch (cause) {
            const failure = { operation: "close file", path: filePath, cause };
            if ("value" in outcome) {
              ({ operation, path } = failure);
              throw cause;
            }
            closeFailures.push(failure);
          }
          if ("error" in outcome) throw outcome.error;
          return outcome.value;
        }

        async function canonicalSnapshot(candidate: string, action: string) {
          path = candidate;
          operation = action;
          if (pathKey(await realpath(candidate)) !== pathKey(candidate)) {
            throw new InputChanged("Path is redirected.");
          }
          return lstat(candidate, { bigint: true });
        }

        async function checkDirectories() {
          await directory.verifyDirectory();
          for (const [parent, previous] of parents) {
            const current = await canonicalSnapshot(parent, "verify target parent");
            if (!current.isDirectory() || !sameIdentity(previous, current)) {
              throw new InputChanged("Target parent identity changed.");
            }
          }
        }

        async function verify(entry: inventoryEntry, file?: FileHandle) {
          const current = await canonicalSnapshot(entry.path, "verify file snapshot");
          if (!current.isFile() || !sameFileSnapshot(entry.snapshot, current)) {
            throw new InputChanged("File snapshot changed.");
          }
          if (file) {
            operation = "inspect opened file";
            if (!sameFileSnapshot(entry.snapshot, await file.stat({ bigint: true }))) {
              throw new InputChanged("Opened file snapshot changed.");
            }
          }
        }

        async function verifyBytes(entry: inventoryEntry, expected: fingerprint) {
          await verify(entry);
          operation = "open verified file";
          const file = await open(path, "r");
          await using(file, async () => {
            await verify(entry, file);
            operation = "read verified file";
            const matches = await hashFile(expected, (buffer, length, position) =>
              file.read(buffer, 0, length, position),
            );
            await verify(entry, file);
            operation = "verify file digest";
            if (
              !matches ||
              (expected.mode !== undefined &&
                Number(entry.snapshot.mode & 0o7777n) !== expected.mode)
            ) {
              throw new InputChanged("File bytes or permissions changed.");
            }
          });
        }

        async function syncDirectory(candidate: string) {
          await checkDirectories();
          path = candidate;
          operation = "open directory for sync";
          const file = await open(candidate, "r");
          await using(file, async () => {
            operation = "sync directory";
            const code = await syncJournalDirectory(file);
            if (code) directorySyncLimitations.push({ path: candidate, code });
          });
        }

        async function verifyReceiptAbsent() {
          path = receiptPath;
          operation = "verify receipt absence";
          try {
            await lstat(receiptPath);
          } catch (error) {
            if (errorCode(error) === "ENOENT") return;
            throw error;
          }
          throw new InputChanged("Receipt already exists.");
        }

        const receipt = {
          schemaVersion: 1,
          state: "committed" as const,
          transactionId: record.transactionId,
          journalSha256: journal.sha256,
        };

        try {
          await directory.verifyDirectory();
          if (
            record.targets.length !== roles.length ||
            new Set(record.targets.map((entry) => entry.role)).size !== roles.length
          ) {
            throw new InputChanged("Unexpected publish roles.");
          }
          const identities = new Set<string>();
          const paths = new Set<string>();
          for (const entry of record.targets) {
            activeRole = entry.role;
            const member = inventory[entry.role];
            if (!member) throw new InputChanged("Missing publish role.");
            const { original, staged } = member;
            path = original.path;
            operation = "verify publish inventory";
            if (
              pathKey(join(target.gameRoot, entry.targetPath)) !== pathKey(original.canonical) ||
              pathKey(original.path) !== pathKey(original.canonical) ||
              pathKey(join(target.gameRoot, entry.stagePath)) !== pathKey(staged.path) ||
              pathKey(dirname(staged.path)) !== pathKey(directory.path)
            ) {
              throw new InputChanged("Target or staged path differs from the checked inventory.");
            }
            for (const file of [original, staged]) {
              path = file.path;
              const key = `${file.snapshot.dev}:${file.snapshot.ino}`;
              if (
                identities.has(key) ||
                paths.has(pathKey(path)) ||
                file.snapshot.dev !== target.rootSnapshot.dev
              ) {
                throw new InputChanged("Publish paths alias or cross devices.");
              }
              identities.add(key);
              paths.add(pathKey(path));
            }
            const parent = dirname(original.path);
            const current = await canonicalSnapshot(parent, "inspect target parent");
            if (!current.isDirectory() || current.dev !== target.rootSnapshot.dev) {
              throw new InputChanged("Target parent has changed type or device.");
            }
            if (!parents.has(parent)) parents.set(parent, current);
          }
          activeRole = undefined;
          await verifyBytes(journal, journal);
          await verifyReceiptAbsent();
          for (const role of roles) {
            activeRole = role;
            const member = inventory[role];
            if (!member) throw new InputChanged("Missing publish role.");
            await verifyBytes(member.original, member.old);
          }
          for (const role of roles) {
            activeRole = role;
            const member = inventory[role];
            if (!member) throw new InputChanged("Missing publish role.");
            await verifyBytes(member.staged, member.new);
            await verifyBytes(member.original, member.old);
            await checkDirectories();
            await verify(member.staged);
            await verify(member.original);
            path = member.original.path;
            operation = "replace target";
            const state = await inspectGameState(target.executable);
            if (state) return { ...state, operation, role, journalPath };
            await rename(member.staged.path, member.original.path);
            await syncDirectory(dirname(member.original.path));
            await syncDirectory(directory.path);
          }
          const installed: { role: role; entry: inventoryEntry }[] = [];
          for (const role of roles) {
            activeRole = role;
            const member = inventory[role];
            if (!member) throw new InputChanged("Missing publish role.");
            await checkDirectories();
            const snapshot = await canonicalSnapshot(
              member.original.path,
              "inspect installed target",
            );
            if (!sameIdentity(snapshot, member.staged.snapshot)) {
              throw new InputChanged("Installed file identity differs from its staged source.");
            }
            const entry = { ...member.original, snapshot };
            await verifyBytes(entry, member.new);
            installed.push({ role, entry });
          }
          activeRole = undefined;
          await verifyBytes(journal, journal);
          for (const { role, entry } of installed) {
            activeRole = role;
            await verify(entry);
          }
          activeRole = undefined;
          await checkDirectories();
          if (target.profile.bundle) {
            operation = "verify published bundle signature";
            path = join(target.gameRoot, target.profile.bundle.path);
            await checkCodeSignature(path);
          }
          const bytes = Buffer.from(JSON.stringify(receipt));
          path = temporaryPath;
          operation = "create receipt temporary file";
          const { handle: writer, identity } = await directory.openVerifiedStageFile(
            "receipt.json.tmp",
            async () => {
              operation = "verify game state before receipt";
              path = target.executable;
              receiptRefusal = await inspectGameState(target.executable);
              if (receiptRefusal) throw receiptRefusal;
              operation = "create receipt temporary file";
              path = temporaryPath;
            },
          );
          tempIdentity = identity;
          const snapshot = await using(writer, async () => {
            operation = "write receipt";
            await writer.writeFile(bytes);
            operation = "sync receipt";
            await writer.sync();
            operation = "inspect written receipt";
            return writer.stat({ bigint: true });
          });
          const temp = { path: temporaryPath, canonical: temporaryPath, snapshot };
          await verifyBytes(temp, {
            sizeBytes: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex"),
          });
          await checkDirectories();
          await verify(temp);
          await verifyReceiptAbsent();
          if (target.profile.bundle) {
            operation = "verify published bundle signature";
            path = join(target.gameRoot, target.profile.bundle.path);
            await checkCodeSignature(path);
          }
          operation = "verify game state before receipt";
          path = target.executable;
          receiptRefusal = await inspectGameState(target.executable);
          if (receiptRefusal) throw receiptRefusal;
          operation = "publish receipt";
          path = receiptPath;
          await rename(temporaryPath, receiptPath);
        } catch (error) {
          const boundary = { operation, path };
          const cleanupFailures: fileDiagnostic[] = [];
          if (tempIdentity) {
            try {
              await directory.verifyDirectory();
              await unlinkOwnedFile(temporaryPath, tempIdentity);
            } catch (cause) {
              cleanupFailures.push({
                operation: "unlink receipt temporary file",
                path: temporaryPath,
                cause,
              });
            }
          }
          if (
            receiptRefusal &&
            (error === receiptRefusal ||
              (error instanceof StageFileError && error.cause === receiptRefusal))
          ) {
            return {
              ...receiptRefusal,
              operation: boundary.operation,
              journalPath,
              ...(closeFailures.length ? { closeFailures } : {}),
              ...(cleanupFailures.length ? { cleanupFailures } : {}),
            };
          }
          if (error instanceof StageFileError || error instanceof StageDirectoryError) {
            for (const failure of error.failures) {
              (failure.operation === "close" ? closeFailures : cleanupFailures).push(failure);
            }
          }
          const changed =
            error instanceof InputChanged ||
            ((error instanceof StageDirectoryError || error instanceof StageFileError) &&
              error.reason === "input-changed") ||
            (!["replace target", "publish receipt", "create receipt temporary file"].includes(
              boundary.operation,
            ) &&
              isRequiredPathDrift(error));
          const wrapped = error instanceof StageDirectoryError || error instanceof StageFileError;
          return {
            ...refusal(
              changed ? "input-changed" : "publish-failed",
              wrapped ? error.path : boundary.path,
              detail(error),
            ),
            operation: wrapped ? error.operation : boundary.operation,
            cause: wrapped ? error.cause : error,
            journalPath,
            ...(activeRole ? { role: activeRole } : {}),
            ...(closeFailures.length ? { closeFailures } : {}),
            ...(cleanupFailures.length ? { cleanupFailures } : {}),
          };
        }
        try {
          await syncDirectory(directory.path);
        } catch (cause) {
          warnings.push(
            cause instanceof StageDirectoryError
              ? { operation: cause.operation, path: cause.path, cause: cause.cause }
              : { operation, path, cause },
          );
        }
        return {
          status: "installed" as const,
          receipt,
          journalPath,
          receiptPath,
          directorySyncLimitations,
          warnings: [...warnings, ...closeFailures],
        };
      }),
    options,
    { beforeLock: beforeRecoveryLock, underLock: reconcileInstallTransaction },
  );
}
