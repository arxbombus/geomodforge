import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { getRawHeader, statFile } from "@electron/asar";
import { afterEach, expect, test, vi } from "vitest";
import { inspectGameState } from "../../src/platform/windows/game-state.ts";
import { workerEntryPath } from "../../src/release/binding-catalog.ts";
import { InputChanged, refusal } from "../../src/shared/install-errors.ts";
import { withInstallTarget } from "../../src/transaction/install-transaction.ts";
import { publishInstallTransaction } from "../../src/transaction/publish-install-transaction.ts";
import { prepareInstallTransaction } from "../../src/transaction/rollback-journal.ts";
import { locate } from "../integrity/fixtures/inspect-integrity.ts";
import { checkedFixture, fixture } from "../release/fixtures/preflight-image.ts";
import { injectSyncCloseFaults, ioError } from "./directory-sync-faults.ts";

const hooks = vi.hoisted(() => ({
  open: vi.fn(),
  unlink: vi.fn(),
  portable: vi.fn(),
  lstat: vi.fn(),
  rename: vi.fn(),
  statfs: vi.fn(),
}));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    unlink: (...args: Parameters<typeof fs.unlink>) => hooks.unlink(...args) ?? fs.unlink(...args),
    lstat: (...args: Parameters<typeof fs.lstat>) => hooks.lstat(...args) ?? fs.lstat(...args),
    open: (...args: Parameters<typeof fs.open>) => hooks.open(...args) ?? fs.open(...args),
    rename: (...args: Parameters<typeof fs.rename>) => hooks.rename(...args) ?? fs.rename(...args),
    statfs: (...args: Parameters<typeof fs.statfs>) => hooks.statfs(...args) ?? fs.statfs(...args),
  };
});

vi.mock("../../src/platform/install-platform.ts", async (original) => {
  const platform = await original<typeof import("../../src/platform/install-platform.ts")>();
  return { selectInstallPlatform: () => platform.selectInstallPlatform() ?? hooks.portable() };
});

const windows = test.runIf(process.platform === "win32");
const roots: string[] = [];
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const actual = await vi.importActual<typeof fs>("node:fs/promises");

afterEach(async () => {
  vi.resetAllMocks();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function setup(portable = process.platform !== "win32", padded = false) {
  const root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), "geomodkit-journal-"));
  roots.push(root);
  const { paths, profile } = await fixture(
    {
      gameRoot: join(root, "game"),
      manifestPath: join(root, "manifest.acf"),
    },
    padded
      ? { transformWorker: (bytes) => Buffer.concat([bytes, Buffer.alloc(4 * 1024 * 1024, 32)]) }
      : {},
  );
  const inputs = [profile.executable, profile.asar, profile.looseWorker];
  const originals = await Promise.all(
    inputs.map(({ path }) => fs.readFile(join(paths.gameRoot, path))),
  );
  const lockDirectory = join(root, "locks");
  const prepare = async () =>
    portable
      ? prepareInstallTransaction(await checkedFixture(paths, profile))
      : withInstallTarget(paths, prepareInstallTransaction, {
          profile,
          lockDirectory,
          gameState: async () => undefined,
          freeBytes: async () => 100_000_000n,
        });
  const verifyLock = async () => {
    if (portable) await expect(fs.readdir(lockDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    else expect(await fs.readdir(lockDirectory)).toEqual([]);
  };
  return { root, paths, profile, inputs, originals, lockDirectory, prepare, padded, verifyLock };
}

type record = Extract<
  Awaited<ReturnType<typeof prepareInstallTransaction>>,
  { record: unknown }
>["record"];

async function verifyPublished(fixture: Awaited<ReturnType<typeof setup>>, journalPath: string) {
  const { paths, profile, originals, inputs } = fixture;
  const record: record = JSON.parse(await fs.readFile(journalPath, "utf8"));
  const root = await fs.stat(paths.gameRoot, { bigint: true });
  expect(record).toMatchObject({
    schemaVersion: 1,
    state: "prepared",
    adapter: { id: "geoplanetical-win32-x64", version: 1 },
    transactionId: basename(dirname(journalPath)),
    gameRoot: { path: paths.gameRoot, dev: String(root.dev), ino: String(root.ino) },
    gameVersion: profile.gameVersion,
    steamBuildId: profile.steam.buildId,
    runtimeVersion: "0.0.0",
  });
  expect(record.targets.map(({ role }) => role)).toEqual(["executable", "asar", "worker"]);
  const stages = new Map<string, string>();
  for (const [index, target] of record.targets.entries()) {
    expect(target.targetPath).toBe(inputs[index]?.path);
    for (const path of [target.backupPath, target.stagePath]) {
      expect(path.split("/")).toEqual([record.transactionId, basename(path)]);
      expect(path).not.toContain("\\");
    }
    expect(await fs.readFile(join(paths.gameRoot, target.targetPath))).toEqual(originals[index]);
    const backup = await fs.readFile(join(paths.gameRoot, target.backupPath));
    expect(backup).toEqual(originals[index]);
    expect(target.old).toEqual({ sizeBytes: backup.length, sha256: hash(backup) });
    const stage = join(paths.gameRoot, target.stagePath);
    stages.set(target.role, stage);
    const bytes = await fs.readFile(stage);
    expect(target.new).toEqual({ sizeBytes: bytes.length, sha256: hash(bytes) });
  }
  const archive = stages.get("asar") ?? "";
  const header = hash(getRawHeader(archive).headerString);
  expect(record.headerJsonSha256).toBe(header);
  expect(JSON.parse(locate(await fs.readFile(stages.get("executable") ?? "")).json)).toEqual([
    { file: "resources\\app.asar", alg: "SHA256", value: header },
  ]);
  const worker = await fs.readFile(stages.get("worker") ?? "");
  const entry = statFile(archive, workerEntryPath);
  expect(entry).toMatchObject({ unpacked: true, size: worker.length });
  expect(entry).not.toHaveProperty("offset");
  const blockSize = 4 * 1024 * 1024;
  const blocks: string[] = [];
  for (let offset = 0; offset < worker.length; offset += blockSize) {
    blocks.push(hash(worker.subarray(offset, offset + blockSize)));
  }
  if (fixture.padded) expect(blocks).toHaveLength(2);
  expect(worker.length % blockSize).toBeGreaterThan(0);
  expect(entry).toMatchObject({
    integrity: {
      algorithm: "SHA256",
      blockSize,
      hash: hash(worker),
      blocks,
    },
  });
}

test("flushes every owned file before publication and retains earlier transactions", async () => {
  const data = await setup(true, true);
  const synced = new Set<string>();
  hooks.open.mockImplementation(async (...args: Parameters<typeof fs.open>) => {
    const file = await actual.open(...args);
    if (args[1] === "wx" && String(args[0]).includes(".geomodkit-transaction-")) {
      const sync = file.sync.bind(file);
      file.sync = async () => {
        await sync();
        synced.add(basename(String(args[0])));
      };
    }
    return file;
  });
  hooks.rename.mockImplementation(async (from: string, to: string) => {
    expect([...synced].sort()).toEqual([
      "app.asar",
      "backup-app.asar",
      "backup-executable.exe",
      "backup-worker.js",
      "integrity-carrier.exe",
      "journal.json.tmp",
      "simulation-worker.bundle.js",
    ]);
    synced.clear();
    await actual.rename(from, to);
  });
  const first = await data.prepare();
  if (!("record" in first) || !first.journalPath) throw new Error(JSON.stringify(first));
  const second = await data.prepare();
  expect(second).toHaveProperty("record");
  await verifyPublished(data, first.journalPath);
  await data.verifyLock();
});

windows(
  "a forced stop leaves readable flushed inventory and a stale lock",
  async () => {
    const data = await setup();
    const child = fork(fileURLToPath(new URL("./fixtures/prepare-child.ts", import.meta.url)), {
      cwd: data.root,
      env: {
        ...process.env,
        TMP: data.root,
        TEMP: data.root,
        APPDATA: data.root,
        GEOMODKIT_SPECIMEN_ROOT: "",
      },
      execArgv: [],
    });
    const exit = once(child, "exit");
    try {
      const message = once(child, "message").then(([value]) => value);
      child.send({ paths: data.paths, profile: data.profile, lockDirectory: data.lockDirectory });
      const outcome = await Promise.race([
        message,
        exit.then(() => {
          throw new Error("Child exited before checkpoint.");
        }),
      ]);
      if (!("record" in outcome)) throw new Error(JSON.stringify(outcome));
      child.kill();
      await exit;
      await verifyPublished(data, outcome.journalPath);
      expect(await fs.readdir(data.lockDirectory)).toHaveLength(1);
      expect(await data.prepare()).toMatchObject({ reason: "target-lock-stale" });
    } finally {
      child.kill();
      await exit;
    }
  },
  20000,
);

test("retains all journal dependencies when the post-publication directory flush fails", async () => {
  const data = await setup();
  let directory = "";
  const trace: string[] = [];
  const syncFault = ioError("EIO");
  const closeFault = new Error("journal directory close");
  hooks.rename.mockImplementation(async (from: string, to: string) => {
    await actual.rename(from, to);
    if (basename(to) === "journal.json") {
      directory = dirname(to);
      trace.push("rename");
    }
  });
  hooks.open.mockImplementation(async (path: string, flags: string) => {
    const file = await actual.open(path, flags);
    if (path === directory && flags === "r") {
      injectSyncCloseFaults(file, trace, { sync: syncFault, close: closeFault });
    }
    return file;
  });
  const outcome = await data.prepare();
  expect(trace).toEqual(["rename", "sync", "close"]);
  expect(outcome).toMatchObject({
    reason: "stage-failed",
    operation: "sync directory",
    path: directory,
  });
  expect("cause" in outcome && outcome.cause).toBe(syncFault);
  expect("closeFailures" in outcome && outcome.closeFailures).toStrictEqual([
    { operation: "close file", path: directory, cause: closeFault },
  ]);
  expect(
    "closeFailures" in outcome &&
      Array.isArray(outcome.closeFailures) &&
      outcome.closeFailures[0]?.cause,
  ).toBe(closeFault);
  await data.verifyLock();
  if (!("journalPath" in outcome) || !outcome.journalPath) throw new Error(JSON.stringify(outcome));
  await verifyPublished(data, outcome.journalPath);
});

test.each(["flush", "space", "rename", "collision", "drift"] as const)(
  "refuses before publication on %s",
  async (failure) => {
    const data = await setup();
    let sentinel: string | undefined;
    const executable = join(data.paths.gameRoot, data.profile.executable.path);
    let transaction: string | undefined;
    hooks.open.mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const file = await actual.open(...args);
      const path = String(args[0]);
      if (basename(path) === "journal.json.tmp") {
        transaction = dirname(path);
        const sync = file.sync.bind(file);
        file.sync = async () => {
          if (failure === "flush") throw ioError("EIO");
          await sync();
          if (failure === "collision") {
            sentinel = join(dirname(path), "journal.json");
            await fs.writeFile(sentinel, "sentinel");
          }
          if (failure === "drift") await fs.writeFile(executable, "external edit");
        };
      }
      return file;
    });
    if (failure === "space") hooks.statfs.mockResolvedValueOnce({ bavail: 0n, bsize: 1n });
    if (failure === "rename") hooks.rename.mockRejectedValue(ioError("EIO"));
    const outcome = await data.prepare();
    const expected = {
      flush: { reason: "stage-failed", operation: "sync journal" },
      space: { reason: "insufficient-space", operation: "check backup and journal space" },
      rename: { reason: "stage-failed", operation: "publish journal" },
      collision: {
        reason: "stage-cleanup-failed",
        outcome: {
          reason: "input-changed",
          operation: "verify reserved path absence",
          path: sentinel,
        },
      },
      drift: { reason: "input-changed", operation: "verify file snapshot" },
    };
    expect(outcome).toMatchObject({ status: "refused", ...expected[failure] });
    await data.verifyLock();
    const directories = (await fs.readdir(data.paths.gameRoot)).filter((name) =>
      name.startsWith(".geomodkit-"),
    );
    if (sentinel && transaction) {
      expect(directories).toEqual([basename(transaction)]);
      expect(await fs.readdir(transaction)).toEqual(["journal.json"]);
      expect(await fs.readFile(sentinel, "utf8")).toBe("sentinel");
    } else {
      expect(directories).toEqual([]);
    }
    const current = await Promise.all(
      data.inputs.map(({ path }) => fs.readFile(join(data.paths.gameRoot, path))),
    );
    expect(current.map(hash)).toEqual(
      (failure === "drift"
        ? [Buffer.from("external edit"), ...data.originals.slice(1)]
        : data.originals
      ).map(hash),
    );
  },
);

for (const [fault, expected] of [
  ["EPERM", "record"],
  ["EACCES", "open directory for sync"],
  ["EBADF", "sync directory"],
  ["close EIO", "close file"],
] as const) {
  test.runIf(fault !== "EPERM" || process.platform === "win32")(
    `handles directory flush outcome ${fault}`,
    async () => {
      const data = await setup();
      hooks.open.mockImplementation((path: string, flags: string) => {
        if (path !== data.paths.gameRoot || flags !== "r") return;
        if (fault === "EACCES") throw ioError(fault);
        return {
          sync: async () => {
            if (fault === "EBADF" || fault === "EPERM") throw ioError(fault);
          },
          close: async () => {
            if (fault === "close EIO") throw ioError("EIO");
          },
        };
      });
      const outcome = await data.prepare();
      if (expected === "record") {
        expect(outcome).toMatchObject({
          record: { state: "prepared" },
          directorySyncLimitations: expect.arrayContaining([
            { path: data.paths.gameRoot, code: "EPERM" },
          ]),
        });
      } else {
        expect(outcome).toMatchObject({
          reason: "stage-failed",
          path: data.paths.gameRoot,
          operation: expected,
          detail: fault === "close EIO" ? "EIO" : fault,
        });
        expect(
          (await fs.readdir(data.paths.gameRoot)).filter((name) => name.startsWith(".geomodkit-")),
        ).toEqual([]);
      }
      await data.verifyLock();
    },
  );
}

test.each(["root replacement", "journal disappearance", "journal EIO", "root EIO"] as const)(
  "classifies %s after publication",
  async (fault) => {
    const data = await setup();
    let journalPath = "";
    hooks.rename.mockImplementation(async (from: string, to: string) => {
      await actual.rename(from, to);
      journalPath = to;
      if (fault === "root replacement") {
        await actual.rename(data.paths.gameRoot, join(data.root, "original-game"));
        await fs.mkdir(data.paths.gameRoot);
      }
      if (fault === "journal disappearance") await fs.unlink(to);
    });
    const rootFault = fault.startsWith("root");
    const cause = ioError(fault === "journal disappearance" ? "ENOENT" : "EIO");
    hooks.lstat.mockImplementation((path: string) => {
      if (
        journalPath &&
        (fault.endsWith("EIO") || fault === "journal disappearance") &&
        path === (rootFault ? data.paths.gameRoot : journalPath)
      ) {
        throw cause;
      }
    });
    const outcome = await data.prepare();
    if (fault !== "root replacement") expect("cause" in outcome && outcome.cause).toBe(cause);
    expect(journalPath).not.toBe("");
    expect(outcome).toMatchObject({
      reason: fault.endsWith("EIO") ? "stage-failed" : "input-changed",
      path: rootFault ? data.paths.gameRoot : journalPath,
      operation: rootFault ? "verify stage directory" : "verify renamed journal identity",
      journalPath,
    });
    const retained =
      fault === "root replacement"
        ? join(data.root, "original-game", basename(dirname(journalPath)))
        : dirname(journalPath);
    expect(await fs.readdir(retained)).toHaveLength(fault === "journal disappearance" ? 6 : 7);
    await data.verifyLock();
  },
);

test.each(["ENOSPC", "growth", "ENOENT", "ENOTDIR"] as const)(
  "cleans partial transaction backup on %s",
  async (fault) => {
    const data = await setup();
    const sourcePath = join(data.paths.gameRoot, data.profile.executable.path);
    const cause = ioError(fault);
    let backupPath: string | undefined;
    let written = 0;
    let oversizedProbe = false;
    hooks.open.mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const file = await actual.open(...args);
      const path = String(args[0]);
      if (
        fault !== "ENOSPC" &&
        path === sourcePath &&
        args[1] === "r" &&
        backupPath === undefined
      ) {
        const read = file.read.bind(file);
        file.read = (async (buffer: Buffer, offset: number, length: number, position: number) => {
          if (backupPath && fault === "ENOENT") throw cause;
          if (backupPath && position === data.profile.executable.sizeBytes) {
            if (fault === "ENOTDIR") throw cause;
            oversizedProbe = true;
            expect(length).toBe(1);
            buffer.writeUInt8(1, offset);
            return { bytesRead: 1, buffer };
          }
          if (backupPath)
            expect(position + length).toBeLessThanOrEqual(data.profile.executable.sizeBytes);
          return read(buffer, offset, length, position);
        }) as typeof file.read;
      }
      if (basename(path) === "backup-executable.exe" && args[1] === "wx") {
        backupPath = path;
        const write = file.write.bind(file);
        file.write = (async (buffer: Buffer, offset: number, length: number, position: number) => {
          if (fault === "ENOSPC" && written > 0) throw cause;
          const result = await write(buffer, offset, fault === "ENOSPC" ? 1 : length, position);
          written += result.bytesWritten;
          return result;
        }) as typeof file.write;
      }
      return file;
    });
    const outcome = await data.prepare();
    expect(backupPath).toBeDefined();
    if (fault === "ENOSPC") {
      expect(written).toBe(1);
      expect("cause" in outcome && outcome.cause).toBe(cause);
      expect(outcome).toMatchObject({
        reason: "stage-failed",
        operation: "write backup",
        path: backupPath,
        detail: "ENOSPC",
      });
    } else if (fault === "growth") {
      expect(oversizedProbe).toBe(true);
      expect(written).toBe(data.profile.executable.sizeBytes);
      const message = "Original bytes differ from the release profile.";
      expect(outcome).toMatchObject({
        status: "refused",
        reason: "input-changed",
        path: sourcePath,
        operation: "verify file snapshot",
        detail: message,
      });
      const drift = "cause" in outcome && outcome.cause;
      expect(drift).toBeInstanceOf(InputChanged);
      expect(drift).toHaveProperty("message", message);
      expect(drift).not.toHaveProperty("cause");
    } else {
      expect(outcome).toMatchObject({
        reason: "input-changed",
        status: "refused",
        operation: "read verified file",
        path: sourcePath,
        detail: cause.message,
      });
      expect("cause" in outcome && outcome.cause).toBe(cause);
    }
    expect(
      (await fs.readdir(data.paths.gameRoot)).filter((name) => name.startsWith(".geomodkit-")),
    ).toEqual([]);
    await data.verifyLock();
    const current = await Promise.all(
      data.inputs.map(({ path }) => fs.readFile(join(data.paths.gameRoot, path))),
    );
    expect(current.map(hash)).toEqual(data.originals.map(hash));
  },
);

test("preserves a directory close fault before journal publication", async () => {
  const data = await setup();
  const cause = ioError("EIO");
  hooks.open.mockImplementation(async (...args: Parameters<typeof fs.open>) => {
    const handle = await actual.open(...args);
    if (args[0] === data.paths.gameRoot && args[1] === "r") {
      const close = handle.close.bind(handle);
      vi.spyOn(handle, "close").mockImplementationOnce(async () => {
        await close();
        throw cause;
      });
    }
    return handle;
  });
  const outcome = await data.prepare();
  expect(outcome).toMatchObject({
    reason: "stage-failed",
    operation: "close file",
    path: data.paths.gameRoot,
  });
  expect("cause" in outcome && outcome.cause).toBe(cause);
  expect(outcome).not.toHaveProperty("closeFailures");
  expect(outcome).not.toHaveProperty("journalPath");
  expect(
    (await fs.readdir(data.paths.gameRoot)).filter((name) =>
      name.startsWith(".geomodkit-transaction-"),
    ),
  ).toEqual([]);
  await data.verifyLock();
  const current = await Promise.all(
    data.inputs.map(({ path }) => fs.readFile(join(data.paths.gameRoot, path))),
  );
  expect(current.map(hash)).toEqual(data.originals.map(hash));
});

test("refuses EPERM from directory sync on an unsupported install host", async () => {
  const data = await setup(true);
  hooks.open.mockImplementation((path: string, flags: string) => {
    if (path !== data.paths.gameRoot || flags !== "r") return;
    return {
      sync: async () => {
        throw ioError("EPERM");
      },
      close: async () => {},
    };
  });
  vi.stubGlobal("process", Object.create(process, { platform: { value: "darwin" } }));
  try {
    await expect(data.prepare()).resolves.toMatchObject({
      reason: "stage-failed",
      path: data.paths.gameRoot,
      operation: "sync directory",
      detail: "EPERM",
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(
    (await fs.readdir(data.paths.gameRoot)).filter((name) => name.startsWith(".geomodkit-")),
  ).toEqual([]);
  await data.verifyLock();
});

test.each([
  ["success", 3, "installed"],
  ["journal readback", 0, "stage-failed"],
  ["readiness running", 0, "game-running"],
  ["readiness unknown", 0, "game-state-unknown"],
  ["first running", 0, "game-running"],
  ["first unknown", 0, "game-state-unknown"],
  ["middle unknown", 1, "game-state-unknown"],
  ["third running", 2, "game-running"],
  ["final running", 3, "game-running"],
  ["original drift", 0, "input-changed"],
  ["redirected target", 0, "input-changed"],
  ["required worker open drift", 0, "input-changed"],
  ["staged digest drift", 1, "input-changed"],
  ["installed drift", 3, "input-changed"],
  ["asar rename", 1, "publish-failed"],
  ["asar sync", 2, "publish-failed"],
  ["receipt stat", 3, "publish-failed"],
  ["receipt creator directory ENOENT", 3, "input-changed", "ENOENT"],
  ["receipt creator directory ENOTDIR", 3, "input-changed", "ENOTDIR"],
  ["receipt creator directory ELOOP", 3, "input-changed", "ELOOP"],
  ["receipt creator directory EIO", 3, "publish-failed", "EIO"],
  ["receipt creator directory ENOSPC", 3, "publish-failed", "ENOSPC"],
  ["receipt creator directory EACCES", 3, "publish-failed", "EACCES"],
  ["receipt creator directory EPERM", 3, "publish-failed", "EPERM"],
  ["receipt temp removed", 3, "input-changed"],
  ["receipt temp replaced", 3, "input-changed"],
  ["receipt stat after handoff", 3, "publish-failed"],
  ["receipt write, close and unlink", 3, "publish-failed"],
  ["receipt write", 3, "publish-failed"],
  ["receipt sync", 3, "publish-failed"],
  ["receipt rename", 3, "publish-failed"],
  ["receipt collision", 3, "input-changed"],
  ["post-commit sync", 3, "installed"],
  ["post-commit sync and close", 3, "installed"],
  ["post-commit close", 3, "installed"],
  ["lock release", 3, "lock-release-failed"],
] as const)("publishes with %s", async (fault, prefix, expected, directoryCode?: string) => {
  const { root, paths, profile, inputs, originals, lockDirectory } = await setup(false);
  hooks.portable.mockReturnValue({ inspectGameState });
  const executable = join(paths.gameRoot, profile.executable.path);
  const asar = join(paths.gameRoot, profile.asar.path);
  const worker = join(paths.gameRoot, profile.looseWorker.path);
  const order = [worker, asar, executable];
  const swaps: string[] = [];
  const events: string[] = [];
  const stagedHashes = new Map<string, string>();
  const injected = Object.assign(new Error(fault), { code: "EIO" });
  const secondary = new Error("secondary close");
  let transaction = "";
  let preparedBytes: Buffer | undefined;
  let committed = false;
  const postCommit = fault.startsWith("post-commit ");
  const postCommitTrace: string[] = [];
  let directoryFaults: ReturnType<typeof injectSyncCloseFaults> | undefined;
  const receiptTrace: string[] = [];
  const unlinkFault = new Error("receipt unlink fault");
  const workerOpenFault = ioError("ENOENT");
  let workerOpenAttempts = 0;
  let samples = 0;
  let injectedPath: string | undefined;
  let closeAttempts = 0;
  let receiptStats = 0;
  let cleanupGuardChecks = 0;
  const directoryCause = Object.assign(new Error("root unavailable"), { code: directoryCode });
  let driftPath: string | undefined;
  const manifest = await actual.readFile(paths.manifestPath);
  const drift = Buffer.from("changed");
  const sentinel = join(root, "sentinel");
  await actual.writeFile(sentinel, "unrelated");
  const originalParent = dirname(asar);
  const redirect = join(root, "redirect");
  const previous = join(root, "previous-resources");

  async function failPath(path: string): Promise<never> {
    injectedPath = path;
    throw injected;
  }

  hooks.rename.mockImplementation(async (source: string, destination: string) => {
    if (order.includes(destination)) {
      swaps.push(destination);
      expect(events.at(-1)).toBe("sample");
      events.push(destination);
      if (destination === asar && fault === "asar rename") await failPath(destination);
      stagedHashes.set(destination, hash(await actual.readFile(source)));
      await actual.rename(source, destination);
      if (fault === "staged digest drift" && destination === worker) {
        expect(swaps).toEqual([worker]);
        const journal: record = JSON.parse(
          await actual.readFile(join(transaction, "journal.json"), "utf8"),
        );
        const entry = journal.targets.find((entry) => entry.role === "asar");
        expect(entry).toBeDefined();
        const staged = join(paths.gameRoot, entry?.stagePath ?? "");
        const snapshot = await actual.lstat(staged, { bigint: true });
        const bytes = await actual.readFile(staged);
        bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
        await actual.writeFile(staged, bytes);
        hooks.lstat.mockImplementation((path, options) =>
          path === staged && options?.bigint ? snapshot : undefined,
        );
        hooks.open.mockImplementation(async (path, flags) => {
          const file = await actual.open(path, flags);
          if (path === staged && flags === "r")
            file.stat = (() => Promise.resolve(snapshot)) as typeof file.stat;
          return file;
        });
        injectedPath = staged;
      }
      if (fault === "installed drift" && destination === executable) {
        driftPath = worker;
        await actual.writeFile(worker, drift);
      }
      return;
    }
    if (basename(destination) === "journal.json") {
      events.push("journal");
      transaction = dirname(destination);
      await actual.rename(source, destination);
      preparedBytes = await actual.readFile(destination);
      if (fault === "redirected target") {
        await actual.mkdir(redirect);
        await actual.writeFile(join(redirect, basename(asar)), drift);
        await actual.rename(originalParent, previous);
        await actual.symlink(
          redirect,
          originalParent,
          process.platform === "win32" ? "junction" : "dir",
        );
        injectedPath = originalParent;
      }
      if (fault === "original drift") {
        driftPath = executable;
        await actual.writeFile(executable, drift);
      }
      return;
    }
    expect(basename(destination)).toBe("receipt.json");
    expect(events.at(-1)).toBe("sample");
    if (fault === "receipt rename") await failPath(destination);
    await actual.rename(source, destination);
    committed = true;
    if (postCommit) postCommitTrace.push("rename");
    events.push("receipt");
  });

  hooks.lstat.mockImplementation((path: string) => {
    if (path === transaction && !committed) events.push("verify transaction directory");
  });
  hooks.open.mockImplementation(async (path: string, flags: string) => {
    if (
      fault === "required worker open drift" &&
      preparedBytes &&
      path === worker &&
      flags === "r"
    ) {
      workerOpenAttempts++;
      throw workerOpenFault;
    }
    const file = await actual.open(path, flags);
    if (path === join(transaction, "journal.json") && flags === "r") {
      events.push("read journal");
      if (fault === "journal readback") file.readFile = () => failPath(path);
    }
    if (swaps.length === 3 && order.includes(path) && flags === "r") {
      const read = file.read.bind(file);
      file.read = ((buffer: Buffer, offset: number, length: number, position: number) => {
        if (position === 0) events.push(`read installed ${path}`);
        return read(buffer, offset, length, position);
      }) as typeof file.read;
    }
    if (path === join(transaction, "receipt.json.tmp") && flags === "wx") {
      expect(events.at(-1)).toBe("sample");
      if (
        directoryCode ||
        [
          "receipt stat",
          "receipt write",
          "receipt write, close and unlink",
          "receipt temp removed",
          "receipt temp replaced",
          "receipt stat after handoff",
        ].includes(fault)
      ) {
        const close = file.close.bind(file);
        file.close = async () => {
          closeAttempts++;
          await close();
          if (fault.startsWith("receipt write")) receiptTrace.push("close");
          throw secondary;
        };
      }
      if (fault === "receipt stat") file.stat = () => failPath(path);
      if (
        directoryCode ||
        fault === "receipt stat after handoff" ||
        fault === "receipt temp removed" ||
        fault === "receipt temp replaced"
      ) {
        const stat = file.stat.bind(file);
        file.stat = (async (options: { bigint: true }) => {
          receiptStats++;
          if (fault === "receipt stat after handoff" && receiptStats === 2) {
            expect(JSON.parse(await actual.readFile(path, "utf8"))).toMatchObject({
              state: "committed",
            });
            hooks.lstat.mockImplementation((candidate) => {
              if (candidate === paths.gameRoot) cleanupGuardChecks++;
            });
            await failPath(path);
          }
          const snapshot = await stat(options);
          if (fault === "receipt temp removed" || fault === "receipt temp replaced") {
            await actual.unlink(path);
            if (fault === "receipt temp replaced") await actual.writeFile(path, drift);
          }
          if (directoryCode) {
            hooks.lstat.mockImplementation((candidate) => {
              if (candidate === paths.gameRoot) {
                cleanupGuardChecks++;
                return Promise.reject(directoryCause);
              }
            });
          }
          return snapshot;
        }) as typeof file.stat;
      }
      if (fault.startsWith("receipt write"))
        file.writeFile = () => {
          receiptTrace.push("write");
          return failPath(path);
        };
      if (fault === "receipt sync") file.sync = () => failPath(path);
      if (fault === "receipt collision")
        await actual.writeFile(join(transaction, "receipt.json"), "foreign");
    }
    if (flags === "r" && fault === "asar sync" && swaps.length === 2 && path === dirname(asar)) {
      file.sync = () => failPath(path);
    }
    if (flags === "r" && postCommit && committed && path === transaction) {
      directoryFaults = injectSyncCloseFaults(file, postCommitTrace, {
        sync: fault === "post-commit close" ? undefined : injected,
        close: fault === "post-commit sync" ? undefined : secondary,
      });
    }
    return file;
  });
  if (fault.startsWith("receipt write")) {
    hooks.unlink.mockImplementation((path: string) => {
      if (path !== join(transaction, "receipt.json.tmp")) return;
      receiptTrace.push("unlink");
      if (fault === "receipt write, close and unlink") return Promise.reject(unlinkFault);
    });
  }
  if (fault === "lock release") {
    hooks.unlink.mockImplementation((path: string) =>
      dirname(path) === lockDirectory ? failPath(path) : undefined,
    );
  }
  const result = await publishInstallTransaction(paths, {
    profile,
    lockDirectory,
    freeBytes: async () => 100_000_000n,
    gameState: async () => {
      samples++;
      events.push("sample");
      const sample = (
        {
          "readiness running": 1,
          "readiness unknown": 1,
          "first running": 3,
          "first unknown": 3,
          "middle unknown": 4,
          "third running": 5,
          "final running": 6,
        } as Record<string, number>
      )[fault];
      if (samples === sample)
        return refusal(
          fault.endsWith("unknown") ? "game-state-unknown" : "game-running",
          executable,
          fault,
        );
    },
  });
  expect(result).toMatchObject(
    expected === "installed" ? { status: expected } : { status: "refused", reason: expected },
  );
  expect(swaps).toEqual(order.slice(0, prefix + (fault === "asar rename" ? 1 : 0)));
  expect(await actual.readFile(paths.manifestPath)).toEqual(manifest);
  expect(await actual.readFile(sentinel, "utf8")).toBe("unrelated");
  if (fault === "lock release") {
    expect(result).toMatchObject({ outcome: { value: { status: "installed" } } });
  } else {
    expect(await actual.readdir(lockDirectory)).toEqual([]);
  }
  if (!transaction) {
    expect(fault.startsWith("readiness")).toBe(true);
    expect(events).toEqual(["sample"]);
    for (const [index, input] of inputs.entries()) {
      expect(await actual.readFile(join(paths.gameRoot, input.path))).toEqual(originals[index]);
    }
    return;
  }

  const journalPath = join(transaction, "journal.json");
  const journalBytes = await actual.readFile(journalPath);
  expect(journalBytes).toEqual(preparedBytes);
  const journal: record = JSON.parse(journalBytes.toString());
  expect(events.indexOf("read journal")).toBeGreaterThan(events.indexOf("journal"));
  if (swaps.length)
    expect(events.indexOf("read journal")).toBeLessThan(events.indexOf(swaps[0] ?? ""));
  for (const [index, entry] of journal.targets.entries()) {
    const destination = join(paths.gameRoot, entry.targetPath);
    const backup = await actual.readFile(join(paths.gameRoot, entry.backupPath));
    expect(backup).toEqual(originals[index]);
    expect(hash(backup)).toBe(entry.old.sha256);
    const readPath =
      fault === "redirected target" && destination.startsWith(originalParent + sep)
        ? join(previous, relative(originalParent, destination))
        : destination;
    const bytes = await actual.readFile(readPath);
    const wasSwapped = order.slice(0, prefix).includes(destination);
    if (destination === driftPath) expect(bytes).toEqual(drift);
    else if (wasSwapped) {
      expect(hash(bytes)).toBe(stagedHashes.get(destination));
      expect({ sizeBytes: bytes.length, sha256: hash(bytes) }).toEqual(entry.new);
    } else expect(bytes).toEqual(originals[index]);
  }
  if (fault === "redirected target") {
    expect(await actual.readFile(join(redirect, basename(asar)))).toEqual(drift);
    expect(result).toMatchObject({ path: injectedPath });
  }
  const receiptPath = join(transaction, "receipt.json");
  if (expected === "installed" || fault === "lock release") {
    expect(JSON.parse(await actual.readFile(receiptPath, "utf8"))).toEqual({
      schemaVersion: 1,
      state: "committed",
      transactionId: journal.transactionId,
      journalSha256: hash(journalBytes),
    });
    expect(events.at(-1)).toBe("receipt");
    for (const path of order) {
      const read = events.indexOf(`read installed ${path}`);
      expect(read).toBeGreaterThan(events.indexOf(executable));
      expect(read).toBeLessThan(events.lastIndexOf("sample"));
    }
  } else if (fault === "receipt collision") {
    expect(await actual.readFile(receiptPath, "utf8")).toBe("foreign");
  } else {
    await expect(actual.lstat(receiptPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(result).toMatchObject({ journalPath });
  }
  if (!directoryCode && (expected === "publish-failed" || fault === "journal readback")) {
    expect(injectedPath).toBeDefined();
    expect(result).toMatchObject({ path: injectedPath, cause: injected });
  }
  if (fault === "receipt stat" || fault === "receipt write") {
    expect(closeAttempts).toBe(1);
    const temp = join(transaction, "receipt.json.tmp");
    if (fault === "receipt stat") {
      expect(result).toMatchObject({
        operation: "inspect created file",
        closeFailures: [expect.objectContaining({ cause: secondary })],
        cleanupFailures: [expect.objectContaining({ operation: "unlink", path: temp })],
      });
      expect(await actual.readFile(temp)).toEqual(Buffer.alloc(0));
    } else {
      expect(result).toMatchObject({
        operation: "write receipt",
        closeFailures: [expect.objectContaining({ cause: secondary })],
      });
      await expect(actual.lstat(temp)).rejects.toMatchObject({ code: "ENOENT" });
    }
  }
  if (directoryCode || fault === "receipt stat after handoff") {
    const temp = join(transaction, "receipt.json.tmp");
    expect(closeAttempts).toBe(1);
    expect(result).toMatchObject({
      closeFailures: [expect.objectContaining({ path: temp, cause: secondary })],
    });
    if (directoryCode) {
      expect(receiptStats).toBe(1);
      expect(cleanupGuardChecks).toBe(2);
      expect(result).toMatchObject({
        path: paths.gameRoot,
        operation: "verify stage directory",
        cause: directoryCause,
        cleanupFailures: [
          expect.objectContaining({
            operation: "unlink",
            path: temp,
            cause: expect.objectContaining({ cause: directoryCause }),
          }),
        ],
      });
      expect(await actual.readFile(temp)).toEqual(Buffer.alloc(0));
    } else {
      expect(receiptStats).toBe(2);
      expect(cleanupGuardChecks).toBe(1);
      expect(result).toMatchObject({ operation: "inspect written receipt" });
      await expect(actual.lstat(temp)).rejects.toMatchObject({ code: "ENOENT" });
    }
  }
  if (fault === "receipt temp removed" || fault === "receipt temp replaced") {
    const temp = join(transaction, "receipt.json.tmp");
    expect(receiptStats).toBe(1);
    expect(closeAttempts).toBe(1);
    expect(result).toMatchObject({
      operation: "inspect created file",
      path: temp,
      closeFailures: [expect.objectContaining({ path: temp, cause: secondary })],
      cleanupFailures: [expect.objectContaining({ operation: "unlink", path: temp })],
    });
    if (fault === "receipt temp removed") {
      expect(result).toMatchObject({ cause: expect.objectContaining({ code: "ENOENT" }) });
      await expect(actual.lstat(temp)).rejects.toMatchObject({ code: "ENOENT" });
    } else {
      expect(result).toMatchObject({
        cause: expect.objectContaining({
          message: "Stage file is redirected or its identity changed.",
        }),
      });
      expect(await actual.readFile(temp)).toEqual(drift);
    }
  }
  if (fault.startsWith("receipt write")) {
    const temp = join(transaction, "receipt.json.tmp");
    expect(receiptTrace).toEqual(["write", "close", "unlink"]);
    expect("cause" in result && result.cause).toBe(injected);
    expect("closeFailures" in result && result.closeFailures).toStrictEqual([
      { operation: "close file", path: temp, cause: secondary },
    ]);
    expect("closeFailures" in result && result.closeFailures?.[0]?.cause).toBe(secondary);
    if (fault === "receipt write, close and unlink") {
      expect(result).toMatchObject({ operation: "write receipt", path: temp });
      expect("cleanupFailures" in result && result.cleanupFailures).toStrictEqual([
        { operation: "unlink receipt temporary file", path: temp, cause: unlinkFault },
      ]);
      expect("cleanupFailures" in result && result.cleanupFailures?.[0]?.cause).toBe(unlinkFault);
      expect(await actual.readFile(temp)).toEqual(Buffer.alloc(0));
    }
  }
  if (postCommit) {
    expect(result).toMatchObject({ status: "installed", receiptPath, journalPath });
    const warnings = [
      ...(fault === "post-commit close"
        ? []
        : [{ operation: "sync directory", path: transaction, cause: injected }]),
      ...(fault === "post-commit sync"
        ? []
        : [{ operation: "close file", path: transaction, cause: secondary }]),
    ];
    expect("warnings" in result && result.warnings).toStrictEqual(warnings);
    for (const [index, warning] of warnings.entries())
      expect("warnings" in result && result.warnings?.[index]?.cause).toBe(warning.cause);
    expect(postCommitTrace).toEqual(
      fault === "post-commit close" && !directoryFaults?.syncLimited
        ? ["rename", "sync", "sync fulfilled", "close"]
        : ["rename", "sync", "close"],
    );
    if (directoryFaults?.syncLimited)
      expect(result).toMatchObject({
        directorySyncLimitations: expect.arrayContaining([{ path: transaction, code: "EPERM" }]),
      });
  }
  if (fault === "staged digest drift") {
    const message = "File bytes or permissions changed.";
    expect(result).toMatchObject({
      operation: "verify file digest",
      path: injectedPath,
      role: "asar",
      detail: message,
    });
    const cause = "cause" in result && result.cause;
    expect(cause).toBeInstanceOf(InputChanged);
    expect(cause).toHaveProperty("message", message);
    expect(cause).not.toHaveProperty("cause");
  }
  if (fault === "required worker open drift") {
    expect(workerOpenAttempts).toBe(1);
    expect(result).toMatchObject({
      operation: "open verified file",
      path: worker,
      role: "worker",
      detail: workerOpenFault.message,
    });
    expect("cause" in result && result.cause).toBe(workerOpenFault);
  }
});
