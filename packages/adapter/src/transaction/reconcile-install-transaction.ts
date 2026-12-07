import { open, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { syncJournalDirectory } from "../platform/directory-sync.ts";
import { appManagementHint } from "../platform/macos/app-management.ts";
import { checkCodeSignature } from "../platform/macos/code-signature.ts";
import { sameFileSnapshot } from "../release/read-only-preflight.ts";
import { type fileDiagnostic, refusal } from "../shared/install-errors.ts";
import {
  isRequiredPathDrift,
  type lockedContext,
  StageFileError,
  withStageDirectory,
} from "./install-transaction.ts";
import {
  RecoveryEvidence,
  readInstallTransaction,
  requireEvidence,
  sameIdentity,
  type verifiedInventory,
} from "./read-install-transaction.ts";

export async function replaceWithVerifiedOriginals(
  context: lockedContext,
  inventory: verifiedInventory,
  verifyTransactionState: () => Promise<void>,
) {
  const { evidence, members, journalPath, verifyDirectories } = inventory;
  const executable = join(context.gameRoot, context.profile.executable.path);
  const originals = new Map(members.map(({ role, target }) => [role, target]));
  const directorySyncLimitations: { path: string; code: string }[] = [];
  const changed = members.filter(({ isOld }) => !isOld);

  async function sample(operation: string) {
    evidence.at(executable, operation);
    const state = await context.inspectGameState(executable);
    if (state)
      return {
        ...state,
        operation,
        journalPath,
        ...(evidence.role ? { role: evidence.role } : {}),
      };
  }

  async function syncDirectory(path: string) {
    evidence.at(path, "open directory for sync");
    const handle = await open(path, "r");
    await evidence.using(handle, async () => {
      evidence.at(path, "sync directory");
      const code = await syncJournalDirectory(handle);
      if (code) directorySyncLimitations.push({ path, code });
    });
  }

  async function verifyOriginals() {
    for (const member of members) {
      evidence.role = member.role;
      await evidence.verify(member.backup, member.old);
      const original = originals.get(member.role);
      requireEvidence(original, "Missing original snapshot.");
      await evidence.verify(original, member.old);
    }
    evidence.role = undefined;
  }

  if (!changed.length) {
    try {
      await verifyTransactionState();
      await verifyOriginals();
      return { originals, verifyOriginals, syncDirectory, sample, directorySyncLimitations };
    } catch (error) {
      return evidence.failure(error);
    }
  }

  try {
    const state = await sample("verify game state before recovery staging");
    if (state) return state;
    evidence.at(context.gameRoot, "check recovery staging space");
    const required = changed.reduce((sum, member) => sum + BigInt(member.old.sizeBytes), 0n);
    const available = await context.freeBytes(context.gameRoot);
    if (available < required) {
      return {
        ...refusal(
          "insufficient-space",
          context.gameRoot,
          "Insufficient space to stage originals.",
        ),
        operation: evidence.operation,
        journalPath,
        requiredBytes: String(required),
        availableBytes: String(available),
      };
    }
    await verifyTransactionState();
  } catch (error) {
    return evidence.failure(error);
  }

  const staged = await withStageDirectory(
    context,
    async (scratch) => {
      try {
        const replacements = [];
        for (const member of changed) {
          evidence.role = member.role;
          const name = `original-${member.role}`;
          const path = join(scratch.path, name);
          const { handle, identity, markConsumed } = await scratch.openVerifiedStageFile(name);
          evidence.at(path, "write recovery scratch");
          const snapshot = await evidence.using(handle, async () => {
            await evidence.verify(member.backup, member.old, async (bytes, position) => {
              evidence.at(path, "write recovery scratch");
              let offset = 0;
              while (offset < bytes.length) {
                const { bytesWritten } = await handle.write(
                  bytes,
                  offset,
                  bytes.length - offset,
                  position + offset,
                );
                if (!bytesWritten) throw new Error("Short scratch write.");
                offset += bytesWritten;
              }
            });
            evidence.at(path, "sync recovery scratch");
            if (member.old.mode !== undefined) await handle.chmod(member.old.mode);
            await handle.sync();
            evidence.at(path, "inspect recovery scratch");
            const snapshot = await handle.stat({ bigint: true });
            requireEvidence(sameIdentity(identity, snapshot), "Scratch identity changed.");
            return snapshot;
          });
          const entry = { path, canonical: path, snapshot };
          await evidence.verify(entry, member.old);
          replacements.push({ member, entry, markConsumed });
        }

        evidence.role = undefined;
        await verifyTransactionState();
        for (const member of members) {
          evidence.role = member.role;
          await evidence.verify(member.backup, member.old);
          await evidence.verify(member.target, member.isOld ? member.old : member.next);
        }
        for (const { member, entry, markConsumed } of replacements) {
          evidence.role = member.role;
          await evidence.verify(member.backup, member.old);
          await evidence.verify(entry, member.old);
          await evidence.verify(member.target, member.next);
          await scratch.verifyDirectory();
          await verifyTransactionState();
          for (const file of [entry, member.target]) {
            requireEvidence(
              sameFileSnapshot(await evidence.snapshot(file.path), file.snapshot),
              "File changed before replacement.",
            );
          }
          await inventory.verifyDiscovery();
          const state = await sample("replace target with original");
          if (state) return state;
          evidence.at(member.target.path, "replace target with original");
          await rename(entry.path, member.target.path);
          markConsumed();
          await verifyDirectories();
          await syncDirectory(dirname(member.target.path));
          await scratch.verifyDirectory();
          await syncDirectory(scratch.path);
          const original = await evidence.entry(member.target.path);
          requireEvidence(
            sameIdentity(original.snapshot, entry.snapshot),
            "Restored target identity differs from scratch.",
          );
          originals.set(member.role, original);
        }
        evidence.role = undefined;
        return { originals, verifyOriginals, syncDirectory, sample, directorySyncLimitations };
      } catch (error) {
        return evidence.failure(error);
      }
    },
    "recovery",
  );

  if (!("status" in staged)) return staged;
  if (staged.reason === "stage-cleanup-failed") {
    const { outcome, cleanupFailures } = staged;
    if ("status" in outcome && "journalPath" in outcome) {
      const closes = cleanupFailures.filter(({ operation }) => operation === "close");
      const removals = cleanupFailures.filter(({ operation }) => operation !== "close");
      const closeFailures = [
        ...("closeFailures" in outcome ? outcome.closeFailures : []),
        ...closes,
      ];
      const cleanup = [
        ...("cleanupFailures" in outcome ? outcome.cleanupFailures : []),
        ...removals,
      ];
      return {
        ...outcome,
        journalPath,
        ...(closeFailures.length ? { closeFailures } : {}),
        ...(cleanup.length ? { cleanupFailures: cleanup } : {}),
      };
    }
    if ("status" in outcome) {
      return evidence.failure(
        new StageFileError(
          outcome.path,
          outcome.cause,
          outcome.operation,
          "failures" in outcome ? outcome.failures : [],
          outcome.reason === "input-changed" ? "input-changed" : "stage-failed",
        ),
        cleanupFailures,
      );
    }
    const [primary, ...secondary] = cleanupFailures;
    if (!primary) throw new Error("Missing cleanup diagnostic.");
    return evidence.failure(
      new StageFileError(
        primary.path,
        primary.cause,
        primary.operation,
        [],
        primary.reason === "input-changed" || isRequiredPathDrift(primary.cause)
          ? "input-changed"
          : "stage-failed",
      ),
      secondary,
    );
  }
  if (staged.reason === "stage-failed" || !("journalPath" in staged)) {
    return evidence.failure(
      new StageFileError(
        staged.path,
        staged.cause,
        staged.operation,
        "failures" in staged ? staged.failures : [],
        staged.reason === "input-changed" ? "input-changed" : "stage-failed",
      ),
    );
  }
  return staged;
}

export async function reconcileInstallTransaction(context: lockedContext) {
  const evidence = new RecoveryEvidence(context);
  try {
    const inventory = await readInstallTransaction(evidence);
    if (!inventory) return;
    const { directory, journalPath, receiptPath, verifyTransactionState, members } = inventory;
    if (inventory.receipt) {
      for (const member of members) {
        evidence.role = member.role;
        await evidence.verify(member.target, member.next);
      }
      evidence.role = undefined;
      await verifyTransactionState();
      return { status: "already-installed" as const, journalPath, receiptPath };
    }
    const result = await replaceWithVerifiedOriginals(context, inventory, verifyTransactionState);
    if ("status" in result) return result;
    const archivePath = join(directory, "recovered-journal.json");
    await result.verifyOriginals();
    if (context.profile.bundle) {
      const bundle = join(context.gameRoot, context.profile.bundle.path);
      evidence.at(bundle, "verify restored bundle signature");
      await checkCodeSignature(bundle);
    }
    await verifyTransactionState();
    const state = await result.sample("verify game state before archiving journal");
    if (state) return state;
    evidence.at(journalPath, "archive recovered journal");
    await rename(journalPath, archivePath);
    const warnings: fileDiagnostic[] = [];
    try {
      await inventory.verifyDirectories();
      await result.syncDirectory(directory);
    } catch (cause) {
      warnings.push({ operation: evidence.operation, path: evidence.path, cause });
    }
    return {
      status: "recovered" as const,
      archivePath,
      hint:
        "Rerun install to install from the recovered originals." +
        (context.profile.bundle ? ` ${appManagementHint}` : ""),
      directorySyncLimitations: result.directorySyncLimitations,
      warnings: [...warnings, ...evidence.closeFailures],
    };
  } catch (error) {
    return evidence.failure(error);
  }
}
