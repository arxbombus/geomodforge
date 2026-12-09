import { createHash } from "node:crypto";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  asarBasename,
  durableRecord,
  installerDiagnostic,
  isBackupComponent,
  macBuild,
  macRolePaths,
  macWorkerBasename,
  matchesCommittedReceipt,
  matchesPreparedJournal,
  pristineRole,
  readRecord,
  transactionArtifacts,
} from "@geomodforge/contracts";
import { comparison, FileFailure, InputChanged, InspectionFailure } from "../model/errors.js";
import type { observedRole } from "../model/observation.js";
import type { journalMember, journalScope, recordObservation } from "../model/records.js";

export const durable = durableRecord;

export const artifactNames = {
  [pristineRole.worker]: [macWorkerBasename, "backup-worker.js"],
  [pristineRole.asar]: [asarBasename, "backup-app.asar"],
  [pristineRole.plist]: ["info.plist", "backup-info.plist"],
  [pristineRole.seal]: ["code-resources", "backup-code-resources"],
  [pristineRole.executable]: ["integrity-carrier", "backup-executable"],
} as const;

function requireRecord(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f\d]{64}$/.test(value);
}

function fingerprint(value: unknown): observedRole {
  const { sizeBytes, sha256, mode } = readRecord(value) ?? {};
  requireRecord(
    typeof sizeBytes === "number" &&
      Number.isSafeInteger(sizeBytes) &&
      sizeBytes >= 0 &&
      isDigest(sha256) &&
      typeof mode === "number" &&
      Number.isInteger(mode) &&
      mode >= 0 &&
      mode <= 0o7777,
    "Invalid role fingerprint.",
  );
  return { sizeBytes, sha256, mode };
}

async function readArtifact(path: string, device: bigint) {
  return readVerifiedArtifact(path, device).catch((cause: unknown) => {
    throw new FileFailure(path, cause);
  });
}

async function readVerifiedArtifact(path: string, device: bigint) {
  const before = await lstat(path, { bigint: true });
  requireRecord(
    before.isFile() &&
      before.dev === device &&
      before.nlink === 1n &&
      before.size <= 1024n * 1024n &&
      (await realpath(path)) === path,
    "Invalid durable record file.",
  );
  await using handle = await open(path, "r");
  const verify = async () => {
    for (const current of [
      await handle.stat({ bigint: true }),
      await lstat(path, { bigint: true }),
    ]) {
      if (
        current.dev !== before.dev ||
        current.ino !== before.ino ||
        current.size !== before.size ||
        current.ctimeNs !== before.ctimeNs ||
        current.mtimeNs !== before.mtimeNs
      )
        throw new InputChanged(path);
    }
  };
  await verify();
  const bytes = await handle.readFile();
  await verify();
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (cause) {
    throw new InspectionFailure(
      installerDiagnostic.malformed,
      "Malformed durable record.",
      [],
      cause,
    );
  }
  const fields = readRecord(value);
  requireRecord(fields, "Expected a durable record object.");
  return {
    fields,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    verify: async () => {
      const after = await lstat(path, { bigint: true }).catch((error: unknown) => {
        throw new InputChanged(path, error);
      });
      if (
        after.dev !== before.dev ||
        after.ino !== before.ino ||
        after.size !== before.size ||
        after.ctimeNs !== before.ctimeNs ||
        after.mtimeNs !== before.mtimeNs
      )
        throw new InputChanged(path);
    },
  };
}

export async function observeRecords(scope: journalScope) {
  const { gameRoot, bundleName } = scope;
  const device = BigInt(gameRoot.dev);
  const directories = (await readdir(gameRoot.path)).filter(
    (name) => name.startsWith(durable.prefix) && !isBackupComponent(name),
  );
  const rechecks: (() => Promise<void>)[] = [];
  let activeDirectory: string | undefined;
  let journalHash: string | undefined;
  let receiptHash: string | undefined;
  let observed: recordObservation = {
    prepared: false,
    committed: false,
    restoring: false,
    recovered: false,
    members: [],
  };
  for (const name of directories) {
    const path = join(gameRoot.path, name);
    const directory = await lstat(path, { bigint: true });
    requireRecord(
      name.length > durable.prefix.length &&
        directory.isDirectory() &&
        directory.dev === device &&
        (await realpath(path)) === path,
      "Invalid transaction directory.",
    );
    const artifacts = await readdir(path);
    rechecks.push(async () => {
      const after = await lstat(path, { bigint: true });
      requireRecord(
        directory.ino === after.ino &&
          directory.dev === after.dev &&
          directory.mtimeNs === after.mtimeNs &&
          directory.ctimeNs === after.ctimeNs,
        "Transaction directory changed during inspection.",
      );
    });
    const { active, archived, committed, restoring, conflict } = transactionArtifacts(artifacts);
    if (conflict)
      throw new FileFailure(
        path,
        new InspectionFailure(
          installerDiagnostic.conflict,
          "Conflicting transaction artifact names.",
        ),
      );

    if (!active && !archived) continue;
    if (active && observed.prepared)
      throw new FileFailure(
        path,
        new InspectionFailure(installerDiagnostic.conflict, "Multiple active journals."),
      );
    if (active) activeDirectory = path;
    const journal = await readArtifact(
      join(path, active ? durable.journal : durable.archive),
      device,
    );
    rechecks.push(journal.verify);
    if (active) journalHash = journal.sha256;
    const j = journal.fields;
    const rows: unknown[] = Array.isArray(j.targets) ? j.targets : [];
    requireRecord(
      matchesPreparedJournal(j, name, gameRoot, macBuild) &&
        isDigest(j.headerJsonSha256) &&
        rows.length === Object.keys(artifactNames).length,
      "Journal does not match the pinned target.",
    );
    const members: journalMember[] = [];
    for (const [roleName, [stageName, backupName]] of Object.entries(artifactNames)) {
      const role = roleName as pristineRole;
      const row = rows.map(readRecord).filter((entry) => entry?.role === role);
      const entry = row[0];
      requireRecord(row.length === 1 && entry, "Journal must describe each role exactly once.");
      const targetPath = `${bundleName}/${macRolePaths[role]}`;
      const stagePath = `${name}/${stageName}`;
      const backupPath = `${name}/${backupName}`;
      const old = fingerprint(entry.old);
      const next = fingerprint(entry.new);
      requireRecord(
        entry.targetPath === targetPath &&
          entry.stagePath === stagePath &&
          entry.backupPath === backupPath &&
          old.sizeBytes === macBuild.pristine[role].sizeBytes &&
          old.sha256 === macBuild.pristine[role].sha256,
        "Journal role paths or original pins do not match.",
      );
      members.push({ role, targetPath, stagePath, backupPath, old, new: next });
    }
    if (committed || restoring) {
      const receiptPath = join(path, committed ? durable.receipt : durable.restoring);
      const receipt = await readArtifact(receiptPath, device);
      const r = receipt.fields;
      if (!matchesCommittedReceipt(r, name, journal.sha256))
        throw new FileFailure(
          receiptPath,
          new InspectionFailure(
            installerDiagnostic.conflict,
            "Receipt does not bind the journal.",
            [
              comparison(
                "journal SHA-256",
                journal.sha256,
                typeof r.journalSha256 === "string" ? r.journalSha256 : null,
              ),
            ],
          ),
        );
      rechecks.push(receipt.verify);
      if (active) receiptHash = receipt.sha256;
    }
    if (active || !observed.prepared)
      observed = {
        prepared: active,
        committed,
        restoring: active && restoring,
        recovered: archived,
        members,
        headerJsonSha256: j.headerJsonSha256,
      };
  }
  return {
    ...observed,
    activeDirectory,
    journalHash,
    receiptHash,
    verify: async () => {
      for (const check of rechecks) await check();
    },
  };
}
