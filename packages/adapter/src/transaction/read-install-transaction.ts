import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, open, readdir } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import geomodforge from "../../../../package.json" with { type: "json" };
import { artifactNames, installRoles, type role, rolePin } from "../release/install-roles.ts";
import { sameFileSnapshot, verifyPinnedManifest } from "../release/read-only-preflight.ts";
import {
  detail,
  errorCode,
  type fileDiagnostic,
  type rawFileDiagnostic,
  refusal,
} from "../shared/install-errors.ts";
import {
  isRequiredPathDrift,
  type lockedContext,
  StageDirectoryError,
  StageFileError,
} from "./install-transaction.ts";
import { pathKey, realpath } from "./installer-lock.ts";
import { type fingerprint, hashFile, type inventoryEntry } from "./rollback-journal.ts";

const prefix = ".geomodforge-transaction-";
class InvalidEvidence extends Error {}

function requireEvidence(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InvalidEvidence(message);
}

function object(value: unknown): Record<string, unknown> {
  requireEvidence(
    value && typeof value === "object" && !Array.isArray(value),
    "Expected an object.",
  );
  return value as Record<string, unknown>;
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function parseFingerprint(value: unknown, modes: boolean): fingerprint {
  const { sizeBytes, sha256, mode } = object(value);
  requireEvidence(
    typeof sizeBytes === "number" &&
      Number.isSafeInteger(sizeBytes) &&
      sizeBytes >= 0 &&
      digest(sha256),
    "Invalid file fingerprint.",
  );
  if (modes) {
    requireEvidence(
      typeof mode === "number" && Number.isInteger(mode) && mode >= 0 && mode <= 0o7777,
      "Invalid journal mode.",
    );
    return { sizeBytes, sha256, mode };
  }
  return { sizeBytes, sha256 };
}

export function sameIdentity(first: BigIntStats, second: BigIntStats) {
  return first.dev === second.dev && first.ino === second.ino;
}

export class RecoveryEvidence {
  path: string;
  operation = "discover transactions";
  role: role | undefined;
  journalPath?: string;
  closeFailures: rawFileDiagnostic[] = [];

  readonly context: lockedContext;

  constructor(context: lockedContext) {
    this.context = context;
    this.path = context.gameRoot;
  }

  at(path: string, operation: string) {
    this.path = path;
    this.operation = operation;
  }

  failure(error: unknown, cleanup: fileDiagnostic[] = []) {
    const wrapped = error instanceof StageDirectoryError || error instanceof StageFileError;
    const failures = [...(wrapped ? error.failures : []), ...cleanup];
    const closeFailures = [
      ...this.closeFailures,
      ...failures.filter(({ operation }) => operation === "close"),
    ];
    const cleanupFailures = failures.filter(({ operation }) => operation !== "close");
    const changed = wrapped
      ? error.reason === "input-changed"
      : error instanceof InvalidEvidence || isRequiredPathDrift(error);
    return {
      ...refusal(
        changed ? "input-changed" : "recovery-failed",
        wrapped ? error.path : this.path,
        detail(error),
      ),
      operation: wrapped ? error.operation : this.operation,
      cause: wrapped ? error.cause : error,
      ...(this.journalPath ? { journalPath: this.journalPath } : {}),
      ...(this.role ? { role: this.role } : {}),
      ...(closeFailures.length ? { closeFailures } : {}),
      ...(cleanupFailures.length ? { cleanupFailures } : {}),
    };
  }

  async using<T>(handle: FileHandle, use: () => Promise<T>) {
    const path = this.path;
    const result = await use().then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    try {
      await handle.close();
    } catch (cause) {
      if ("value" in result) {
        this.at(path, "close file");
        throw cause;
      }
      this.closeFailures.push({ operation: "close", path, cause });
    }
    if ("error" in result) throw result.error;
    return result.value;
  }

  async snapshot(path: string, directory = false, sameDevice = true) {
    this.at(path, directory ? "verify directory" : "verify file snapshot");
    const snapshot = await lstat(path, { bigint: true });
    requireEvidence(
      (directory ? snapshot.isDirectory() : snapshot.isFile()) &&
        (!sameDevice || snapshot.dev === this.context.rootSnapshot.dev) &&
        pathKey(await realpath(path)) === pathKey(path),
      "Path is redirected, has the wrong type, or crosses devices.",
    );
    requireEvidence(
      directory || snapshot.nlink === 1n,
      "Evidence file must have exactly one link.",
    );
    return snapshot;
  }

  async directory(path: string, expected: BigIntStats) {
    requireEvidence(
      sameIdentity(await this.snapshot(path, true), expected),
      "Directory identity changed.",
    );
  }

  async optional(path: string) {
    this.at(path, "inspect transaction artifact");
    try {
      await lstat(path);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return false;
      throw error;
    }
    return true;
  }

  async read<T>(entry: inventoryEntry, use: (file: FileHandle) => Promise<T>, sameDevice = true) {
    const { path, snapshot } = entry;
    const verify = async (file: FileHandle) => {
      requireEvidence(
        sameFileSnapshot(snapshot, await this.snapshot(path, false, sameDevice)),
        "File snapshot changed.",
      );
      this.at(path, "inspect opened file");
      requireEvidence(
        sameFileSnapshot(snapshot, await file.stat({ bigint: true })),
        "Opened file snapshot changed.",
      );
    };
    requireEvidence(
      sameFileSnapshot(snapshot, await this.snapshot(path, false, sameDevice)),
      "File snapshot changed.",
    );
    this.at(path, "open verified file");
    const file = await open(path, "r");
    return this.using(file, async () => {
      await verify(file);
      this.at(path, "read verified file");
      const result = await use(file);
      await verify(file);
      return result;
    });
  }

  async verify(
    entry: inventoryEntry,
    expected: fingerprint,
    copy?: Parameters<typeof hashFile>[2],
  ) {
    await this.read(entry, async (file) => {
      const matches = await hashFile(
        expected,
        (buffer, length, position) => {
          this.at(entry.path, "read verified file");
          return file.read(buffer, 0, length, position);
        },
        copy,
      );
      this.at(entry.path, "verify file digest");
      requireEvidence(
        matches &&
          (expected.mode === undefined || Number(entry.snapshot.mode & 0o7777n) === expected.mode),
        "File fingerprint changed.",
      );
    });
  }

  async classifyTarget(
    entry: inventoryEntry,
    old: fingerprint,
    next: fingerprint,
    committed: boolean,
  ) {
    return this.read(entry, async (file) => {
      const read = (buffer: Buffer, length: number, position: number) =>
        file.read(buffer, 0, length, position);
      const size = entry.snapshot.size;
      const mode = Number(entry.snapshot.mode & 0o7777n);
      const matchesMode = (expected: fingerprint) =>
        expected.mode === undefined || expected.mode === mode;
      const isOld =
        matchesMode(old) && size === BigInt(old.sizeBytes) && (await hashFile(old, read));
      const isNew =
        matchesMode(next) &&
        (isOld
          ? old.sizeBytes === next.sizeBytes && old.sha256 === next.sha256
          : size === BigInt(next.sizeBytes) && (await hashFile(next, read)));
      this.at(entry.path, "classify target fingerprint");
      requireEvidence(isOld || isNew, "Target matches neither journal fingerprint.");
      requireEvidence(!committed || isNew, "Committed receipt requires all new targets.");
      return { isOld, isNew };
    });
  }

  async entry(path: string, sameDevice = true) {
    return { path, canonical: path, snapshot: await this.snapshot(path, false, sameDevice) };
  }

  async verifyResolvedPath(requested: string, canonical: string) {
    this.at(requested, "verify resolved input path");
    requireEvidence(
      pathKey(await realpath(requested)) === pathKey(canonical),
      "Input path resolution changed.",
    );
  }

  async manifest() {
    const { manifestPath, manifestSnapshot, manifestResolutionFailure, profile, requestedPaths } =
      this.context;
    if (manifestResolutionFailure) {
      this.at(manifestResolutionFailure.path, "resolve pinned manifest");
      throw manifestResolutionFailure.cause;
    }
    requireEvidence(manifestSnapshot, "Missing pinned manifest snapshot.");
    await this.verifyResolvedPath(requestedPaths.manifestPath, manifestPath);
    const entry = await this.entry(manifestPath, false);
    requireEvidence(
      sameFileSnapshot(entry.snapshot, manifestSnapshot),
      "Manifest snapshot changed.",
    );
    await this.read(
      entry,
      async (file) => {
        try {
          await verifyPinnedManifest(file, Number(entry.snapshot.size), profile);
        } catch (error) {
          const code = errorCode(error);
          if (code && code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
          throw new InvalidEvidence(detail(error), { cause: error });
        }
      },
      false,
    );
  }

  async names() {
    const { gameRoot, rootSnapshot, requestedPaths } = this.context;
    await this.verifyResolvedPath(requestedPaths.gameRoot, gameRoot);
    await this.directory(gameRoot, rootSnapshot);
    this.at(gameRoot, "discover transactions");
    return (await readdir(gameRoot)).filter((name) => name.startsWith(prefix));
  }
}

export async function beforeRecoveryLock(context: lockedContext) {
  const evidence = new RecoveryEvidence(context);
  try {
    const { active } = await scanTransactions(evidence);
    if (!active) return false;
    await evidence.manifest();
    return true;
  } catch (error) {
    return evidence.failure(error);
  }
}

async function scanTransactions(evidence: RecoveryEvidence) {
  const entries = new Map<
    string,
    {
      directorySnapshot: BigIntStats;
      journal: BigIntStats | undefined;
      receipt: BigIntStats | undefined;
      archive: BigIntStats | undefined;
    }
  >();
  let active:
    | {
        directory: string;
        directorySnapshot: BigIntStats;
        journalPath: string;
        receiptPath: string;
        hasReceipt: boolean;
      }
    | undefined;
  for (const name of await evidence.names()) {
    const directory = join(evidence.context.gameRoot, name);
    const directorySnapshot = await evidence.snapshot(directory, true);
    requireEvidence(name.length > prefix.length, "Missing transaction identifier.");
    const journalPath = join(directory, "journal.json");
    const receiptPath = join(directory, "receipt.json");
    const archivePath = join(directory, "recovered-journal.json");
    const hasJournal = await evidence.optional(journalPath);
    if (hasJournal) evidence.journalPath ??= journalPath;
    const journal = hasJournal ? await evidence.snapshot(journalPath) : undefined;
    const hasReceipt = await evidence.optional(receiptPath);
    if (hasReceipt) evidence.journalPath ??= journalPath;
    const receipt = hasReceipt ? await evidence.snapshot(receiptPath) : undefined;
    const hasArchive = await evidence.optional(archivePath);
    await evidence.directory(directory, directorySnapshot);
    const archive = hasArchive ? await evidence.snapshot(archivePath) : undefined;
    if (hasJournal && hasArchive) {
      evidence.at(archivePath, "verify transaction discovery");
      requireEvidence(false, "Active journal conflicts with recovered journal.");
    }
    if (hasReceipt && !hasJournal) {
      evidence.at(receiptPath, "verify transaction discovery");
      requireEvidence(false, "Receipt has no active journal.");
    }
    entries.set(directory, { directorySnapshot, journal, receipt, archive });
    if (!hasJournal) continue;
    evidence.at(journalPath, "verify transaction discovery");
    requireEvidence(!active, "Multiple active install journals.");
    active = { directory, directorySnapshot, journalPath, receiptPath, hasReceipt };
  }
  return { entries, active };
}

export async function readInstallTransaction(evidence: RecoveryEvidence) {
  const { context } = evidence;
  const { gameRoot, rootSnapshot, profile } = context;
  const roles = installRoles(profile);
  const scanned = await scanTransactions(evidence);
  if (!scanned.active) return;
  const { directory, directorySnapshot, journalPath, receiptPath, hasReceipt } = scanned.active;

  function sameArtifact(before: BigIntStats | undefined, after: BigIntStats | undefined) {
    return before && after ? sameFileSnapshot(before, after) : before === after;
  }

  async function verifyDiscovery() {
    const current = await scanTransactions(evidence);
    evidence.at(gameRoot, "verify transaction discovery");
    requireEvidence(
      current.entries.size === scanned.entries.size,
      "Transaction directories changed.",
    );
    for (const [path, before] of scanned.entries) {
      evidence.at(path, "verify transaction discovery");
      const after = current.entries.get(path);
      requireEvidence(
        after &&
          sameIdentity(before.directorySnapshot, after.directorySnapshot) &&
          sameArtifact(before.journal, after.journal) &&
          sameArtifact(before.receipt, after.receipt) &&
          sameArtifact(before.archive, after.archive),
        "Transaction artifacts changed.",
      );
    }
  }
  await evidence.manifest();
  const manifest = context.manifestSnapshot;
  requireEvidence(manifest, "Missing pinned manifest snapshot.");
  const identities = new Set([`${manifest.dev}:${manifest.ino}`]);
  async function distinctEntry(path: string) {
    const entry = await evidence.entry(path);
    const key = `${entry.snapshot.dev}:${entry.snapshot.ino}`;
    requireEvidence(!identities.has(key), "Transaction files alias.");
    identities.add(key);
    return entry;
  }
  async function record<T>(path: string, validate: (fields: Record<string, unknown>) => T) {
    const entry = await distinctEntry(path);
    requireEvidence(entry.snapshot.size <= 65536n, "Transaction record exceeds 64 KiB.");
    return evidence.read(entry, async (file) => {
      const bytes = Buffer.alloc(Number(entry.snapshot.size));
      for (let offset = 0; offset < bytes.length; ) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        requireEvidence(bytesRead > 0, "Truncated transaction record.");
        offset += bytesRead;
      }
      const { bytesRead } = await file.read(Buffer.alloc(1), 0, 1, bytes.length);
      requireEvidence(bytesRead === 0, "Transaction record grew during read.");
      evidence.at(path, "validate transaction record");
      let decoded: unknown;
      try {
        decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      } catch (error) {
        throw new InvalidEvidence("Malformed transaction record.", { cause: error });
      }
      return {
        entry,
        value: validate(object(decoded)),
        fingerprint: {
          sizeBytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        },
      };
    });
  }

  const id = basename(directory);
  const journal = await record(journalPath, (fields) => {
    const root = object(fields.gameRoot);
    const adapter = object(fields.adapter);
    requireEvidence(
      fields.schemaVersion === 1 &&
        fields.state === "prepared" &&
        fields.transactionId === id &&
        root.path === gameRoot &&
        root.dev === String(rootSnapshot.dev) &&
        root.ino === String(rootSnapshot.ino) &&
        adapter.id === profile.adapter.id &&
        adapter.version === profile.adapter.version &&
        fields.gameVersion === profile.gameVersion &&
        fields.steamBuildId === profile.steam.buildId &&
        fields.runtimeVersion === geomodforge.version &&
        digest(fields.headerJsonSha256) &&
        Array.isArray(fields.targets) &&
        fields.targets.length === roles.length,
      "Journal does not match the pinned installation.",
    );
    const targets = fields.targets.map(object);
    const entries = roles.map((role) => {
      evidence.role = role;
      evidence.at(journalPath, "validate journal target");
      const rows = targets.filter((row) => row.role === role);
      requireEvidence(rows.length === 1 && rows[0], "Journal must record each role once.");
      const [row] = rows;
      const expected = rolePin(profile, role);
      requireEvidence(expected, "Unexpected role.");
      const [stageName, backupName] = artifactNames(profile, role);
      const relativePath = (path: string) => relative(gameRoot, path).replaceAll("\\", "/");
      const path = join(gameRoot, expected.path);
      const backupPath = join(directory, backupName);
      const old = parseFingerprint(row.old, Boolean(profile.bundle));
      const next = parseFingerprint(row.new, Boolean(profile.bundle));
      requireEvidence(
        row.targetPath === relativePath(path) &&
          row.stagePath === relativePath(join(directory, stageName)) &&
          row.backupPath === relativePath(backupPath) &&
          old.sizeBytes === expected.sizeBytes &&
          old.sha256 === expected.sha256,
        "Unexpected journal paths or original fingerprint.",
      );
      return { role, path, backupPath, old, next };
    });
    evidence.role = undefined;
    return entries;
  });

  const receipt = hasReceipt
    ? await record(receiptPath, (fields) => {
        requireEvidence(
          fields.schemaVersion === 1 &&
            fields.state === "committed" &&
            fields.transactionId === id &&
            fields.journalSha256 === journal.fingerprint.sha256,
          "Receipt does not bind to the active journal.",
        );
      })
    : undefined;

  const parents = new Map<string, BigIntStats>();
  const members: {
    role: role;
    target: inventoryEntry;
    backup: inventoryEntry;
    old: fingerprint;
    next: fingerprint;
    isOld: boolean;
    isNew: boolean;
  }[] = [];
  for (const { role, path, backupPath, old, next } of journal.value) {
    evidence.role = role;
    const parent = dirname(path);
    if (!parents.has(parent)) parents.set(parent, await evidence.snapshot(parent, true));
    const backup = await distinctEntry(backupPath);
    await evidence.verify(backup, old);
    const target = await distinctEntry(path);
    const state = await evidence.classifyTarget(target, old, next, receipt !== undefined);
    members.push({ role, target, backup, old, next, ...state });
  }
  evidence.role = undefined;

  async function verifyDirectories() {
    await evidence.verifyResolvedPath(context.requestedPaths.gameRoot, gameRoot);
    await evidence.directory(gameRoot, rootSnapshot);
    await evidence.directory(directory, directorySnapshot);
    for (const [path, snapshot] of parents) await evidence.directory(path, snapshot);
  }

  async function verifyTransactionState() {
    await verifyDirectories();
    await evidence.manifest();
    await evidence.verify(journal.entry, journal.fingerprint);
    if (receipt) await evidence.verify(receipt.entry, receipt.fingerprint);
    await verifyDirectories();
    await verifyDiscovery();
  }
  await verifyTransactionState();
  return {
    evidence,
    directory,
    journal,
    journalPath,
    receiptPath,
    receipt,
    members,
    verifyDirectories,
    verifyDiscovery,
    verifyTransactionState,
  };
}

export type verifiedInventory = NonNullable<Awaited<ReturnType<typeof readInstallTransaction>>>;
export { requireEvidence };
