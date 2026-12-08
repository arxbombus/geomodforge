import { createHash } from "node:crypto";
import type * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { windows } from "../../../../scripts/test-support/platform-gates.ts";
import { refusal } from "../../src/shared/install-errors.ts";
import { withInstallerLock } from "../../src/transaction/installer-lock.ts";
import { publishInstallTransaction } from "../../src/transaction/publish-install-transaction.ts";
import { fixture } from "../release/fixtures/preflight-image.ts";
import { injectSyncCloseFaults, ioError } from "./directory-sync-faults.ts";

const hooks = vi.hoisted(() => ({
  open: vi.fn(),
  lstat: vi.fn(),
  rmdir: vi.fn(),
  rename: vi.fn(),
  readdir: vi.fn(),
  unlink: vi.fn(),
  mkdtemp: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof fs>();
  return {
    ...actual,
    lstat: (...args: Parameters<typeof fs.lstat>) => hooks.lstat(...args) ?? actual.lstat(...args),
    readdir: (...args: Parameters<typeof fs.readdir>) =>
      hooks.readdir(...args) ?? actual.readdir(...args),
    rmdir: (...args: Parameters<typeof fs.rmdir>) => hooks.rmdir(...args) ?? actual.rmdir(...args),
    open: (...args: Parameters<typeof fs.open>) => hooks.open(...args) ?? actual.open(...args),
    rename: (...args: Parameters<typeof fs.rename>) =>
      hooks.rename(...args) ?? actual.rename(...args),
    unlink: (...args: Parameters<typeof fs.unlink>) =>
      hooks.unlink(...args) ?? actual.unlink(...args),
    mkdtemp: (...args: Parameters<typeof fs.mkdtemp>) =>
      hooks.mkdtemp(...args) ?? actual.mkdtemp(...args),
  };
});
vi.mock("../../src/platform/install-platform.ts", async (original) => {
  const platform = await original<typeof import("../../src/platform/install-platform.ts")>();
  return {
    selectInstallPlatform: () =>
      platform.selectInstallPlatform() ?? { inspectGameState: async () => undefined },
  };
});
vi.mock("../../src/platform/directory-sync.ts", async (original) => {
  const platform = await original<typeof import("../../src/platform/directory-sync.ts")>();
  return {
    syncJournalDirectory: (file: Parameters<typeof platform.syncJournalDirectory>[0]) =>
      hooks.sync(file) ?? platform.syncJournalDirectory(file),
  };
});

const actual = await vi.importActual<typeof fs>("node:fs/promises");
const roots: string[] = [];
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
afterEach(async () => {
  vi.resetAllMocks();
  await Promise.all(
    roots.splice(0).map((path) => actual.rm(path, { recursive: true, force: true })),
  );
});

async function setup() {
  const root = await actual.mkdtemp(join(await actual.realpath(tmpdir()), "geomodforge-recovery-"));
  roots.push(root);
  const { paths, profile } = await fixture({
    gameRoot: join(root, "game"),
    manifestPath: join(root, "manifest.acf"),
  });
  const lockDirectory = join(root, "locks");
  const targets = [
    join(paths.gameRoot, profile.executable.path),
    join(paths.gameRoot, profile.asar.path),
    join(paths.gameRoot, profile.looseWorker.path),
  ] as const;
  const sentinels = ["save-sentinel", "mod-sentinel"].map((name) => join(paths.gameRoot, name));
  await Promise.all(sentinels.map((path) => actual.writeFile(path, basename(path))));
  const hashes = (paths: readonly string[]) =>
    Promise.all(paths.map(async (path) => sha256(await actual.readFile(path))));
  const originals = await hashes(targets);
  const sentinelHashes = await hashes(sentinels);
  const gameState = vi.fn<
    NonNullable<NonNullable<Parameters<typeof publishInstallTransaction>[1]>["gameState"]>
  >(async () => undefined);
  const install = (gameRoot = paths.gameRoot) =>
    publishInstallTransaction(
      { ...paths, gameRoot },
      {
        profile,
        lockDirectory,
        gameState,
        freeBytes: async () => 100_000_000n,
      },
    );
  async function interrupt(prefix: number) {
    let swaps = 0;
    hooks.rename.mockImplementation((_source: string, destination: string) => {
      if (targets.includes(destination) && swaps++ === prefix) throw ioError("EIO");
    });
    if (prefix === 3) {
      hooks.open.mockImplementation((path: string) => {
        if (basename(path) === "receipt.json.tmp") throw ioError("ENOSPC");
      });
    }
    const result = await install();
    expect(result).toMatchObject({ reason: "publish-failed" });
    if (!("journalPath" in result)) throw new Error("Missing active journal.");
    hooks.open.mockReset();
    hooks.rename.mockReset();
    return result.journalPath as string;
  }
  async function verifyCleanup() {
    expect(await actual.readdir(lockDirectory)).toEqual([]);
    expect(
      (await actual.readdir(paths.gameRoot)).filter((name) =>
        name.startsWith(".geomodforge-stage-"),
      ),
    ).toEqual([]);
    expect(await hashes(sentinels)).toEqual(sentinelHashes);
  }
  return {
    install,
    interrupt,
    targets,
    originals,
    hashes,
    paths,
    verifyCleanup,
    lockDirectory,
    gameState,
  };
}

test.each([0, 1, 2, 3])("recovers publish prefix %i and retries with history", async (prefix) => {
  const image = await setup();
  const journalPath = await image.interrupt(prefix);
  const directory = dirname(journalPath);
  const metadata = await actual.readFile(journalPath);
  const backups = (await actual.readdir(directory))
    .filter((name) => name.startsWith("backup-"))
    .map((name) => join(directory, name));
  const hashes = await image.hashes(backups);
  const archivePath = join(directory, "recovered-journal.json");
  expect(await image.install()).toMatchObject({ status: "recovered", archivePath });
  expect(await actual.readFile(archivePath)).toEqual(metadata);
  expect(await image.hashes(backups)).toEqual(hashes);
  expect(await image.hashes(image.targets)).toEqual(image.originals);
  expect(
    hooks.rename.mock.calls.filter(([source]) => basename(source).startsWith("original-")),
  ).toHaveLength(prefix);
  expect(hooks.unlink.mock.calls.some(([path]) => basename(path).startsWith("original-"))).toBe(
    false,
  );
  await image.verifyCleanup();

  await image.interrupt(1);
  expect(await image.install()).toMatchObject({ status: "recovered" });
  const installed = await image.install();
  expect(installed).toMatchObject({ status: "installed" });
  hooks.rename.mockClear();
  hooks.mkdtemp.mockClear();
  hooks.open.mockClear();
  expect(await image.install()).toMatchObject({ status: "already-installed" });
  expect(hooks.rename).not.toHaveBeenCalled();
  expect(hooks.mkdtemp).not.toHaveBeenCalled();
  expect(
    hooks.open.mock.calls.filter(
      ([path, mode]) => path.startsWith(image.paths.gameRoot) && mode !== "r",
    ),
  ).toEqual([]);
  await image.verifyCleanup();
});

test("recovers a known non-prefix mix", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(2);
  const [executable, asar] = image.targets;
  await actual.copyFile(join(dirname(journalPath), "integrity-carrier.exe"), executable);
  await actual.copyFile(join(dirname(journalPath), "backup-app.asar"), asar);
  expect(await image.install()).toMatchObject({ status: "recovered" });
  expect(await image.hashes(image.targets)).toEqual(image.originals);
});

test.each([
  "malformed",
  "ambiguous",
  "orphan receipt",
  "wrong root",
  "wrong paths",
  "damaged backup",
  "missing target",
  "third state",
  "updated manifest",
  "invalid receipt",
  "archive collision",
  "committed mixed",
] as const)("refuses %s before any root write", async (kind) => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const directory = dirname(journalPath);
  const receiptPath = join(directory, "receipt.json");
  const [executable] = image.targets;
  const bytes = await actual.readFile(journalPath);
  const journal = JSON.parse(bytes.toString());
  switch (kind) {
    case "malformed":
      await actual.writeFile(journalPath, "{");
      break;
    case "ambiguous": {
      const second = await actual.mkdtemp(join(image.paths.gameRoot, ".geomodforge-transaction-"));
      await actual.copyFile(journalPath, join(second, "journal.json"));
      break;
    }
    case "orphan receipt":
      await actual.rename(journalPath, receiptPath);
      break;
    case "wrong root":
      journal.gameRoot.ino = "0";
      await actual.writeFile(journalPath, JSON.stringify(journal));
      break;
    case "wrong paths":
      journal.targets[0].backupPath = "foreign";
      await actual.writeFile(journalPath, JSON.stringify(journal));
      break;
    case "damaged backup":
      await actual.appendFile(join(directory, "backup-app.asar"), "foreign");
      break;
    case "missing target":
      await actual.unlink(executable);
      break;
    case "third state":
      await actual.appendFile(executable, "foreign");
      break;
    case "updated manifest":
      await actual.appendFile(image.paths.manifestPath, "foreign");
      break;
    case "invalid receipt":
      await actual.writeFile(receiptPath, "{}");
      break;
    case "archive collision":
      await actual.writeFile(join(directory, "recovered-journal.json"), "foreign");
      break;
    case "committed mixed":
      await actual.writeFile(
        receiptPath,
        JSON.stringify({
          schemaVersion: 1,
          state: "committed",
          transactionId: basename(directory),
          journalSha256: sha256(bytes),
        }),
      );
      break;
  }
  hooks.mkdtemp.mockClear();
  hooks.open.mockClear();
  expect(await image.install()).toMatchObject({ reason: "input-changed" });
  expect(hooks.mkdtemp).not.toHaveBeenCalled();
  expect(hooks.rename).not.toHaveBeenCalled();
  expect(
    hooks.open.mock.calls.filter(
      ([path, mode]) => path.startsWith(image.paths.gameRoot) && mode !== "r",
    ),
  ).toEqual([]);
  await image.verifyCleanup();
});

test.each([
  "rename",
  "sync",
  "scratch create",
  "scratch write",
  "inspect scratch",
  "missing backup",
] as const)("preserves primary %s failure and leaves the journal active", async (kind) => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const worker = image.targets[2];
  const backup = join(dirname(journalPath), "backup-worker.js");
  const before = await image.hashes(image.targets);
  const cause = ioError(
    kind.startsWith("scratch") ? "ENOSPC" : kind === "missing backup" ? "ENOENT" : "EIO",
  );
  let path = worker;
  switch (kind) {
    case "rename":
      hooks.rename.mockRejectedValue(cause);
      break;
    case "sync":
      path = dirname(worker);
      hooks.sync.mockRejectedValue(cause);
      break;
    case "scratch create":
      path = image.paths.gameRoot;
      hooks.mkdtemp.mockRejectedValue(cause);
      break;
    case "missing backup":
      path = backup;
      hooks.open.mockImplementation((path: string) => {
        if (path === backup) throw cause;
      });
      break;
    default:
      hooks.open.mockImplementation(async (candidate: string, mode: string) => {
        const file = await actual.open(candidate, mode);
        if (basename(candidate) === "original-worker" && mode === "wx") {
          path = candidate;
          vi.spyOn(file, kind === "scratch write" ? "write" : "stat").mockRejectedValue(cause);
          const actualClose = file.close.bind(file);
          vi.spyOn(file, "close").mockImplementationOnce(async () => {
            await actualClose();
            throw ioError("EPERM");
          });
        }
        return file;
      });
  }
  const operations = {
    rename: "replace target with original",
    sync: "sync directory",
    "scratch create": "create stage directory",
    "scratch write": "write recovery scratch",
    "inspect scratch": "inspect created file",
    "missing backup": "open verified file",
  };
  const result = await image.install();
  expect(result).toMatchObject({
    reason: kind === "missing backup" ? "input-changed" : "recovery-failed",
    operation: operations[kind],
    path,
    cause,
    journalPath,
  });
  if (kind === "scratch write" || kind === "inspect scratch") {
    expect(result).toMatchObject({ closeFailures: [{ path, cause: { code: "EPERM" } }] });
  }
  expect(await image.hashes(image.targets)).toEqual(kind === "sync" ? image.originals : before);
  expect(await actual.readFile(journalPath)).toBeDefined();
  if (kind === "sync")
    expect(hooks.unlink.mock.calls.some(([path]) => basename(path) === "original-worker")).toBe(
      false,
    );
  if (kind === "inspect scratch") {
    expect(await actual.readFile(path)).toEqual(Buffer.alloc(0));
  } else {
    await image.verifyCleanup();
  }
});

test("refuses to swap when the game state changes during staging", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const before = await image.hashes(image.targets);
  image.gameState
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(refusal("game-running", image.targets[0], "Game started."));
  expect(await image.install()).toMatchObject({ reason: "game-running", journalPath });
  expect(await image.hashes(image.targets)).toEqual(before);
  expect(hooks.rename).not.toHaveBeenCalled();
  await image.verifyCleanup();
});

test.each(["sync", "sync and close", "close"])(
  "returns the archive with a post-commit %s warning",
  async (scenario) => {
    const image = await setup();
    const journalPath = await image.interrupt(2);
    const journalBytes = await actual.readFile(journalPath);
    const directory = dirname(journalPath);
    const archivePath = join(directory, "recovered-journal.json");
    const syncFault = ioError("EIO");
    const closeFault = new Error("archive directory close");
    const trace: string[] = [];
    let archived = false;
    let directoryFaults: ReturnType<typeof injectSyncCloseFaults> | undefined;
    hooks.rename.mockImplementation(async (from: string, to: string) => {
      await actual.rename(from, to);
      if (from === journalPath && to === archivePath) {
        archived = true;
        trace.push("rename");
      }
    });
    hooks.open.mockImplementation(async (path: string, flags: string) => {
      const file = await actual.open(path, flags);
      if (archived && path === directory && flags === "r") {
        directoryFaults = injectSyncCloseFaults(file, trace, {
          sync: scenario === "close" ? undefined : syncFault,
          close: scenario === "sync" ? undefined : closeFault,
        });
      }
      return file;
    });
    const result = await image.install();
    expect(result).toMatchObject({ status: "recovered", archivePath });
    const warnings = [
      ...(scenario === "close"
        ? []
        : [{ operation: "sync directory", path: directory, cause: syncFault }]),
      ...(scenario === "sync"
        ? []
        : [
            {
              operation: scenario === "close" ? "close file" : "close",
              path: directory,
              cause: closeFault,
            },
          ]),
    ];
    expect("warnings" in result && result.warnings).toStrictEqual(warnings);
    for (const [index, warning] of warnings.entries())
      expect("warnings" in result && result.warnings?.[index]?.cause).toBe(warning.cause);
    expect(trace).toEqual(
      scenario === "close" && !directoryFaults?.syncLimited
        ? ["rename", "sync", "sync fulfilled", "close"]
        : ["rename", "sync", "close"],
    );
    if (directoryFaults?.syncLimited)
      expect(result).toMatchObject({
        directorySyncLimitations: expect.arrayContaining([{ path: directory, code: "EPERM" }]),
      });
    expect(await actual.readFile(archivePath)).toEqual(journalBytes);
    await expect(actual.stat(journalPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await image.hashes(image.targets)).toEqual(image.originals);
    await image.verifyCleanup();
  },
);

test("keeps a foreign scratch occupant and reports cleanup beside the primary failure", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const cause = ioError("EIO");
  let foreignPath = "";
  hooks.rename.mockImplementation(async (source: string) => {
    foreignPath = source;
    await actual.rename(source, join(dirname(source), "displaced-original"));
    await actual.writeFile(source, "foreign", { flag: "wx" });
    throw cause;
  });
  expect(await image.install()).toMatchObject({
    reason: "recovery-failed",
    operation: "replace target with original",
    cause,
    journalPath,
    cleanupFailures: [{ operation: "verify owned file" }, { operation: "rmdir" }],
  });
  expect(await actual.readFile(foreignPath, "utf8")).toBe("foreign");
  expect(await actual.readdir(image.lockDirectory)).toEqual([]);
});

test("clean-stage disk exhaustion preserves the target set", async () => {
  const image = await setup();
  hooks.mkdtemp.mockRejectedValue(ioError("ENOSPC"));
  expect(await image.install()).toMatchObject({
    reason: "stage-failed",
    cause: { code: "ENOSPC" },
  });
  expect(await image.hashes(image.targets)).toEqual(image.originals);
  await image.verifyCleanup();
});

windows("serializes recovery through a canonical root alias", async () => {
  const image = await setup();
  await image.interrupt(1);
  const alias = join(dirname(image.paths.gameRoot), "alias");
  await actual.symlink(image.paths.gameRoot, alias, "junction");
  expect(
    await withInstallerLock(
      await actual.realpath(image.paths.gameRoot),
      async () => image.install(alias),
      image.lockDirectory,
    ),
  ).toMatchObject({ reason: "target-locked" });
  expect(await image.install(alias)).toMatchObject({ status: "recovered" });
  await image.verifyCleanup();
});

windows("refuses a junction in the recovery target path", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const resources = dirname(image.targets[1]);
  const relocated = join(dirname(image.paths.gameRoot), "relocated-resources");
  await actual.rename(resources, relocated);
  await actual.symlink(relocated, resources, "junction");
  expect(await image.install()).toMatchObject({ reason: "input-changed", journalPath });
  expect(hooks.rename).not.toHaveBeenCalled();
  await image.verifyCleanup();
});

windows("records tolerated EPERM from recovery directory sync", async () => {
  const image = await setup();
  await image.interrupt(1);
  hooks.open.mockImplementation(async (path: string, mode: string) => {
    const file = await actual.open(path, mode);
    if ((await file.stat()).isDirectory())
      vi.spyOn(file, "sync").mockRejectedValue(ioError("EPERM"));
    return file;
  });
  expect(await image.install()).toMatchObject({
    status: "recovered",
    directorySyncLimitations: expect.arrayContaining([
      { path: dirname(image.targets[2]), code: "EPERM" },
    ]),
  });
  await image.verifyCleanup();
});

test("ignores an abandoned receipt temporary file", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(3);
  const temporary = join(dirname(journalPath), "receipt.json.tmp");
  await actual.writeFile(temporary, "partial");
  expect(await image.install()).toMatchObject({ status: "recovered" });
  expect(await actual.readFile(temporary, "utf8")).toBe("partial");
  expect(await image.hashes(image.targets)).toEqual(image.originals);
  await image.verifyCleanup();
});

test("honors lock contention before applying recovery", async () => {
  const image = await setup();
  await image.interrupt(1);
  const before = await image.hashes(image.targets);
  expect(
    await withInstallerLock(
      await actual.realpath(image.paths.gameRoot),
      () => image.install(),
      image.lockDirectory,
    ),
  ).toMatchObject({ reason: "target-locked" });
  expect(await image.hashes(image.targets)).toEqual(before);
  expect(hooks.rename).not.toHaveBeenCalled();
  await image.verifyCleanup();
});

test.each([
  ["ENOTDIR", "input-changed"],
  ["ELOOP", "input-changed"],
  ["EACCES", "recovery-failed"],
  ["EPERM", "recovery-failed"],
])("classifies required backup open %s as %s", async (code, reason) => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const path = join(dirname(journalPath), "backup-app.asar");
  const cause = ioError(code ?? "");
  hooks.open.mockImplementation((candidate: string) => {
    if (candidate === path) throw cause;
  });
  expect(await image.install()).toMatchObject({
    reason,
    path,
    operation: "open verified file",
    cause,
    journalPath,
    role: "asar",
  });
  expect(hooks.rename).not.toHaveBeenCalled();
  await image.verifyCleanup();
});

test("reports missing pinned manifest as required-path drift for an active journal", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  await actual.unlink(image.paths.manifestPath);
  expect(await image.install()).toMatchObject({
    reason: "input-changed",
    operation: "resolve pinned manifest",
    path: image.paths.manifestPath,
    journalPath,
    cause: { code: "ENOENT" },
  });
  expect(hooks.rename).not.toHaveBeenCalled();
  await image.verifyCleanup();
});

test("promotes a standalone cleanup failure and leaves the journal active", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  let foreignPath = "";
  hooks.rename.mockImplementationOnce(async (source: string, destination: string) => {
    foreignPath = join(dirname(source), "foreign");
    await actual.rename(source, destination);
    await actual.writeFile(foreignPath, "foreign", { flag: "wx" });
  });
  expect(await image.install()).toMatchObject({
    reason: "recovery-failed",
    operation: "rmdir",
    cause: { code: "ENOTEMPTY" },
    journalPath,
  });
  expect(await actual.readFile(foreignPath, "utf8")).toBe("foreign");
  expect(await actual.readFile(journalPath)).toBeDefined();
  expect(await image.hashes(image.targets)).toEqual(image.originals);
  expect(await actual.readdir(image.lockDirectory)).toEqual([]);
});

test.each([
  ["second journal", "staging"],
  ["archive collision", "staging"],
  ["new residue", "staging"],
  ["orphan receipt", "swap"],
  ["second journal", "swap"],
  ["archive collision", "archival"],
] as const)("review 1 discovery rejects %s introduced at %s", async (conflict, boundary) => {
  const image = await setup();
  const journalPath = await image.interrupt(boundary === "archival" ? 0 : 3);
  const before = await image.hashes(image.targets);
  let conflictPath: string | undefined;
  const addConflict = async () => {
    if (conflict === "archive collision") {
      conflictPath = join(dirname(journalPath), "recovered-journal.json");
      await actual.writeFile(conflictPath, "foreign");
    } else {
      const dir = await actual.mkdtemp(join(image.paths.gameRoot, ".geomodforge-transaction-"));
      if (conflict === "second journal")
        await actual.copyFile(journalPath, join(dir, "journal.json"));
      if (conflict === "orphan receipt") {
        conflictPath = join(dir, "receipt.json");
        await actual.writeFile(conflictPath, "{}");
      }
    }
    return undefined;
  };
  image.gameState.mockReset().mockResolvedValue(undefined);
  if (boundary === "staging") {
    image.gameState.mockImplementationOnce(addConflict);
  } else {
    let scans = 0;
    hooks.readdir.mockImplementation((path: string) => {
      if (path === image.paths.gameRoot && ++scans === (boundary === "swap" ? 7 : 5)) {
        return addConflict().then(() => actual.readdir(path));
      }
    });
  }
  hooks.mkdtemp.mockClear();
  expect(await image.install()).toMatchObject({
    reason: "input-changed",
    journalPath,
    operation: "verify transaction discovery",
    ...(conflictPath ? { path: conflictPath } : {}),
  });
  if (boundary !== "swap") expect(hooks.mkdtemp).not.toHaveBeenCalled();
  expect(hooks.rename).not.toHaveBeenCalled();
  expect(await image.hashes(image.targets)).toEqual(before);
  await image.verifyCleanup();
});

test.each([
  [1, 7, "replace target with original"],
  [0, 5, "verify game state before archiving journal"],
] as const)(
  "refuses a game started during final discovery for prefix %i",
  async (prefix, finalScan, operation) => {
    const image = await setup();
    const journalPath = await image.interrupt(prefix);
    const journal = await actual.readFile(journalPath);
    const before = await image.hashes(image.targets);
    let scans = 0;
    let running = false;
    hooks.readdir.mockImplementation((path: string) => {
      if (path === image.paths.gameRoot) scans++;
    });
    hooks.lstat.mockImplementation((path: string) => {
      if (path === journalPath && scans === finalScan) running = true;
    });
    image.gameState.mockImplementation(async () =>
      running
        ? refusal("game-running", image.targets[0], "Game started during discovery.")
        : undefined,
    );

    expect(await image.install()).toMatchObject({ reason: "game-running", operation, journalPath });
    expect(hooks.rename).not.toHaveBeenCalled();
    expect(await actual.readFile(journalPath)).toEqual(journal);
    expect(await image.hashes(image.targets)).toEqual(before);
    await image.verifyCleanup();
  },
);

test("refuses an active journal hard-linked to a retained archive", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const history = await actual.mkdtemp(join(image.paths.gameRoot, ".geomodforge-transaction-"));
  const archive = join(history, "recovered-journal.json");
  await actual.link(journalPath, archive);
  const journal = await actual.readFile(journalPath);
  const before = await image.hashes(image.targets);
  hooks.mkdtemp.mockClear();
  const result = await image.install();
  expect(result).toMatchObject({
    reason: "input-changed",
    operation: "verify file snapshot",
    detail: "Evidence file must have exactly one link.",
  });
  expect([journalPath, archive]).toContain("path" in result && result.path);
  expect(hooks.mkdtemp).not.toHaveBeenCalled();
  expect(hooks.rename).not.toHaveBeenCalled();
  expect(await actual.readFile(journalPath)).toEqual(journal);
  expect(await actual.readFile(archive)).toEqual(journal);
  expect(await image.hashes(image.targets)).toEqual(before);
  await image.verifyCleanup();
});

test("refuses receipt publication when the game starts during receipt staging", async () => {
  const image = await setup();
  let running = false;
  hooks.open.mockImplementation((path: string) => {
    if (basename(path) === "receipt.json.tmp") running = true;
  });
  image.gameState.mockImplementation(async () =>
    running ? refusal("game-running", image.targets[0], "Game started during staging.") : undefined,
  );
  const result = await image.install();
  expect(result).toMatchObject({
    reason: "game-running",
    operation: "verify game state before receipt",
  });
  if (!("journalPath" in result)) throw new Error("Missing active journal.");
  const contents = await actual.readdir(dirname(result.journalPath as string));
  expect(contents).toContain("journal.json");
  expect(contents).not.toContain("receipt.json");
  expect(contents).not.toContain("receipt.json.tmp");
  await image.verifyCleanup();
});

test.each([
  ["ENOENT", "input-changed"],
  ["ENOTDIR", "input-changed"],
  ["ELOOP", "input-changed"],
  ["EIO", "recovery-failed"],
  ["ENOSPC", "recovery-failed"],
  ["EACCES", "recovery-failed"],
  ["EPERM", "recovery-failed"],
] as const)("review 2 cleanup classifies rmdir %s", async (code, reason) => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const cause = ioError(code);
  hooks.rmdir.mockRejectedValue(cause);
  expect(await image.install()).toMatchObject({ reason, operation: "rmdir", cause, journalPath });
  expect(await actual.readFile(journalPath)).toBeDefined();
  expect(await actual.readdir(image.lockDirectory)).toEqual([]);
});

test.each([false, true])(
  "review 2 cleanup reports the verification guard with earlier refusal %s",
  async (earlierRefusal) => {
    const image = await setup();
    const journalPath = await image.interrupt(1);
    const cause = ioError("ENOENT");
    let scratch = "";
    let failGuard = false;
    hooks.mkdtemp.mockImplementation(async (prefix: string) => {
      scratch = await actual.mkdtemp(prefix);
      return scratch;
    });
    hooks.lstat.mockImplementation((path: string) => {
      if (path === scratch && failGuard) throw cause;
    });
    if (earlierRefusal) {
      image.gameState
        .mockReset()
        .mockResolvedValueOnce(undefined)
        .mockImplementationOnce(async () => {
          failGuard = true;
          return refusal("game-running", image.targets[0], "Game started.");
        });
    } else {
      hooks.sync
        .mockImplementationOnce(() => Promise.resolve())
        .mockImplementationOnce(async () => {
          failGuard = true;
        });
    }
    const result = await image.install();
    const diagnostic = { operation: "verify stage directory", path: scratch, cause };
    expect(result).toMatchObject(
      earlierRefusal
        ? {
            reason: "game-running",
            cleanupFailures: expect.arrayContaining([expect.objectContaining(diagnostic)]),
            journalPath,
          }
        : { reason: "input-changed", ...diagnostic, journalPath },
    );
    expect(hooks.rmdir).not.toHaveBeenCalled();
    expect(await actual.readdir(image.lockDirectory)).toEqual([]);
  },
);

test.each([
  ["backup", "fingerprint"],
  ["target", "fingerprint"],
  ["target", "committed mix"],
  ["manifest", "invalid UTF-8"],
  ["journal", "truncated"],
  ["receipt", "truncated"],
  ["journal", "malformed"],
  ["receipt", "malformed"],
  ["journal", "schema"],
  ["receipt", "schema"],
  ["journal", "read EIO"],
  ["receipt", "read EIO"],
] as const)("review 3 keeps primary %s %s alongside close failure", async (artifact, problem) => {
  const image = await setup();
  const journalPath = await image.interrupt(problem === "committed mix" ? 1 : 3);
  const directory = dirname(journalPath);
  const receiptPath = join(directory, "receipt.json");
  if (artifact === "receipt" || problem === "committed mix") {
    await actual.writeFile(
      receiptPath,
      JSON.stringify({
        schemaVersion: 1,
        state: "committed",
        transactionId: basename(directory),
        journalSha256: sha256(await actual.readFile(journalPath)),
      }),
    );
  }
  const path = {
    backup: join(directory, "backup-executable.exe"),
    manifest: image.paths.manifestPath,
    target: image.targets[0],
    journal: journalPath,
    receipt: receiptPath,
  }[artifact];
  if (problem === "fingerprint") {
    const bytes = await actual.readFile(path);
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    await actual.writeFile(path, bytes);
  }
  if (problem === "invalid UTF-8") await actual.writeFile(path, Buffer.from([0xff]));
  if (problem === "malformed") await actual.writeFile(path, "{");
  if (problem === "schema") await actual.writeFile(path, "{}");
  const closeCause = ioError("EIO");
  const readCause = ioError("EIO");
  hooks.open.mockImplementation(async (candidate: string, mode: string) => {
    const handle = await actual.open(candidate, mode);
    if (candidate !== path || mode !== "r") return handle;
    const close = handle.close.bind(handle);
    vi.spyOn(handle, "close").mockImplementation(async () => {
      await close();
      throw closeCause;
    });
    if (problem === "truncated") {
      const read = handle.read.bind(handle);
      vi.spyOn(handle, "read").mockImplementationOnce(async () => {
        await actual.truncate(path, 0);
        return read(Buffer.alloc(1), 0, 1, 0);
      });
    }
    if (problem === "read EIO") vi.spyOn(handle, "read").mockRejectedValue(readCause);
    return handle;
  });
  const operation =
    problem === "fingerprint" || problem === "committed mix"
      ? artifact === "target"
        ? "classify target fingerprint"
        : "verify file digest"
      : problem === "malformed" || problem === "schema"
        ? "validate transaction record"
        : "read verified file";
  const result = await image.install();
  expect(result).toMatchObject({
    reason: problem === "read EIO" ? "recovery-failed" : "input-changed",
    operation,
    path,
    journalPath,
    closeFailures: [{ operation: "close", path, cause: closeCause }],
    ...(problem === "read EIO" ? { cause: readCause } : {}),
  });
  expect(hooks.rename).not.toHaveBeenCalled();
  await image.verifyCleanup();
});

test("review journal-path note carries the discovered journal on receipt inspect failure", async () => {
  const image = await setup();
  const journalPath = await image.interrupt(1);
  const path = join(dirname(journalPath), "receipt.json");
  const cause = ioError("EACCES");
  hooks.lstat.mockImplementation((candidate: string) => {
    if (candidate === path) throw cause;
  });
  expect(await image.install()).toMatchObject({
    reason: "recovery-failed",
    operation: "inspect transaction artifact",
    path,
    cause,
    journalPath,
  });
  await image.verifyCleanup();
});
