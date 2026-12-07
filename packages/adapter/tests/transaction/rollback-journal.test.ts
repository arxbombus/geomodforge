import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getRawHeader, statFile } from "@electron/asar";
import { afterEach, expect, test, vi } from "vitest";
import { workerEntryPath } from "../../src/release/binding-catalog.ts";
import { withInstallTarget } from "../../src/transaction/install-transaction.ts";
import { prepareInstallTransaction } from "../../src/transaction/rollback-journal.ts";
import { locate } from "../integrity/fixtures/inspect-integrity.ts";
import { checkedFixture, fixture } from "../release/fixtures/preflight-image.ts";

const hooks = vi.hoisted(() => ({
  open: vi.fn(),
  lstat: vi.fn(),
  rename: vi.fn(),
  statfs: vi.fn(),
}));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    lstat: (...args: Parameters<typeof fs.lstat>) => hooks.lstat(...args) ?? fs.lstat(...args),
    open: (...args: Parameters<typeof fs.open>) => hooks.open(...args) ?? fs.open(...args),
    rename: (...args: Parameters<typeof fs.rename>) => hooks.rename(...args) ?? fs.rename(...args),
    statfs: (...args: Parameters<typeof fs.statfs>) => hooks.statfs(...args) ?? fs.statfs(...args),
  };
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

function ioError(code: string) {
  return Object.assign(new Error(code), { code });
}

test("retains all journal dependencies when the post-publication directory flush fails", async () => {
  const data = await setup();
  let published = false;
  hooks.rename.mockImplementation(async (from: string, to: string) => {
    await actual.rename(from, to);
    published = true;
  });
  hooks.open.mockImplementation((path: string) => {
    if (published && basename(path).startsWith(".geomodkit-transaction-")) {
      return {
        sync: async () => {
          throw ioError("EIO");
        },
        close: async () => {},
      };
    }
  });
  const outcome = await data.prepare();
  expect(outcome).toMatchObject({ reason: "stage-failed", operation: "sync directory" });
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
      expect(outcome).toMatchObject({ reason: "input-changed", path: sourcePath });
    } else {
      expect(outcome).toMatchObject({
        reason: "input-changed",
        operation: "read verified file",
        path: sourcePath,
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
