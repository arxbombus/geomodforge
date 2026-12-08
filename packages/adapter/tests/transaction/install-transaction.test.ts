import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { windows } from "../../../../scripts/test-support/platform-gates.ts";
import { inspectGameState } from "../../src/platform/windows/game-state.ts";
import { refusal } from "../../src/shared/install-errors.ts";
import { withInstallTarget } from "../../src/transaction/install-transaction.ts";
import { realpath, withInstallerLock } from "../../src/transaction/installer-lock.ts";
import { fixture } from "../release/fixtures/preflight-image.ts";

const { openOverride, lstatOverride, unlinkOverride, tasklistOverride, portable } = vi.hoisted(
  () => ({
    portable: vi.fn(),
    openOverride: vi.fn(),
    lstatOverride: vi.fn(),
    unlinkOverride: vi.fn(),
    tasklistOverride: vi.fn(),
  }),
);
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    lstat: (...args: Parameters<typeof fs.lstat>) => lstatOverride(...args) ?? fs.lstat(...args),
    unlink: (...args: Parameters<typeof fs.unlink>) =>
      unlinkOverride(...args) ?? fs.unlink(...args),
    open: (...args: Parameters<typeof fs.open>) => openOverride(...args) ?? fs.open(...args),
  };
});
vi.mock("node:child_process", async (original) => {
  const child = await original<typeof import("node:child_process")>();
  const { promisify } = await import("node:util");
  return {
    ...child,
    execFile: Object.assign(() => {}, {
      [promisify.custom]: tasklistOverride,
    }),
  };
});

vi.mock("../../src/platform/install-platform.ts", async (original) => {
  const platform = await original<typeof import("../../src/platform/install-platform.ts")>();
  return { selectInstallPlatform: () => platform.selectInstallPlatform() ?? portable() };
});

const roots: string[] = [];
afterEach(async () => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(usePortable = true) {
  if (usePortable) portable.mockReturnValue({ inspectGameState });
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-transaction-"));
  roots.push(root);
  const gameRoot = join(root, "game");
  const { paths, profile } = await fixture({ gameRoot, manifestPath: join(root, "manifest.acf") });
  const floor =
    2n *
    BigInt(profile.executable.sizeBytes + profile.asar.sizeBytes + profile.looseWorker.sizeBytes);
  const options = {
    profile,
    lockDirectory: join(root, "locks"),
    gameState: vi.fn<typeof inspectGameState>().mockResolvedValue(undefined),
    freeBytes: vi.fn(async () => floor),
  };
  const use = vi.fn(async () => "ready");
  return { root, paths, options, use, floor };
}

windows("denies junction escapes and master descendants before lock setup", async () => {
  const { root, paths, options, use } = await setup();
  const temp = join(root, "temp");
  const specimen = join(temp, "specimens");
  const master = join(specimen, "master-copy", "game");
  await mkdir(master, { recursive: true });
  const alias = join(temp, "escape");
  await symlink(paths.gameRoot, alias, "junction");
  vi.stubEnv("TEMP", temp);
  vi.stubEnv("TMP", temp);
  vi.stubEnv("GEOMODFORGE_SPECIMEN_ROOT", specimen);
  for (const gameRoot of [alias, master]) {
    expect(await withInstallTarget({ ...paths, gameRoot }, use, options)).toMatchObject({
      reason: "target-out-of-scope",
    });
  }
  await expect(readdir(options.lockDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  expect(options.gameState).not.toHaveBeenCalled();
});

windows("serializes junction aliases and preserves an exited holder's lock", async () => {
  const { root, paths, options, use } = await setup();
  const alias = join(root, "alias");
  await symlink(paths.gameRoot, alias, "junction");
  const entered = Promise.withResolvers<void>();
  const leave = Promise.withResolvers<void>();
  const owner = withInstallTarget(
    paths,
    async () => {
      entered.resolve();
      await leave.promise;
      return "owner";
    },
    options,
  );
  await Promise.race([
    entered.promise,
    owner.then((result) => {
      throw new Error(JSON.stringify(result));
    }),
  ]);
  try {
    const names = await readdir(options.lockDirectory);
    expect(names).toHaveLength(1);
    const contender = { ...options, freeBytes: vi.fn(async () => 0n) };
    expect(await withInstallTarget({ ...paths, gameRoot: alias }, use, contender)).toMatchObject({
      reason: "target-locked",
    });
    expect(contender.freeBytes).not.toHaveBeenCalled();
    expect(use).not.toHaveBeenCalled();
    expect(await readdir(options.lockDirectory)).toEqual(names);
    leave.resolve();
    await expect(owner).resolves.toBe("owner");
    await expect(withInstallTarget(paths, use, options)).resolves.toBe("ready");
    const child = spawnSync(process.execPath, ["-e", ""], {
      env: {
        ...process.env,
        TEMP: root,
        TMP: root,
        APPDATA: root,
        LOCALAPPDATA: root,
        USERPROFILE: root,
      },
    });
    expect(child.status).toBe(0);
    const [name] = names;
    if (!name) throw new Error("Missing lock file.");
    const lock = join(options.lockDirectory, name);
    await writeFile(lock, JSON.stringify({ pid: child.pid, root: paths.gameRoot }));
    expect(await withInstallTarget(paths, use, options)).toMatchObject({
      reason: "target-lock-stale",
      path: lock,
    });
    expect(await readdir(options.lockDirectory)).toEqual(names);
  } finally {
    leave.resolve();
    await owner;
  }
});

test("releases the lock on low space and callback errors", async () => {
  const { paths, options, use, floor } = await setup();
  const executable = join(paths.gameRoot, options.profile.executable.path);
  const before = await readFile(executable);
  options.freeBytes.mockResolvedValueOnce(floor - 1n);
  expect(await withInstallTarget(paths, use, options)).toMatchObject({
    reason: "insufficient-space",
    requiredBytes: String(floor),
    availableBytes: String(floor - 1n),
  });
  expect(await readFile(executable)).toEqual(before);
  const callbackFault = new Error("callback failed");
  await expect(
    withInstallTarget(
      paths,
      async () => {
        throw callbackFault;
      },
      options,
    ),
  ).rejects.toBe(callbackFault);
  await expect(withInstallTarget(paths, use, options)).resolves.toBe("ready");
});

test("preserves a probe collision and refuses a game running at the final query", async () => {
  const { paths, options, use } = await setup();
  const path = join(paths.gameRoot, "sentinel");
  await writeFile(path, "keep");
  expect(
    await withInstallTarget(paths, use, { ...options, probeName: () => "sentinel" }),
  ).toMatchObject({ reason: "target-not-writable", path });
  expect(await readFile(path, "utf8")).toBe("keep");
  options.gameState
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(refusal("game-running", paths.gameRoot, "running"));
  expect(await withInstallTarget(paths, use, options)).toMatchObject({ reason: "game-running" });
  expect(use).not.toHaveBeenCalled();
  await expect(withInstallTarget(paths, use, options)).resolves.toBe("ready");
});

test("detects a replaced manifest before writable probes", async () => {
  const { root, paths, options, use, floor } = await setup();
  options.freeBytes.mockImplementationOnce(async () => {
    const bytes = await readFile(paths.manifestPath);
    await rename(paths.manifestPath, join(root, "previous.acf"));
    await writeFile(paths.manifestPath, bytes);
    return floor;
  });
  expect(await withInstallTarget(paths, use, options)).toMatchObject({ reason: "input-changed" });
  expect(use).not.toHaveBeenCalled();
  expect(await readdir(options.lockDirectory)).toEqual([]);
});

test("releases an acquired lock when writing owner metadata fails", async () => {
  const { paths, options, use } = await setup();
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  openOverride.mockImplementation((path, flags) => {
    if (flags !== "wx" || !String(path).endsWith(".lock")) return;
    return fs.open(path, flags).then((file) => {
      vi.spyOn(file, "writeFile").mockRejectedValueOnce(new Error("metadata failed"));
      return file;
    });
  });
  try {
    expect(await withInstallTarget(paths, use, options)).toMatchObject({
      reason: "lock-unavailable",
      detail: "metadata failed",
    });
    expect(await readdir(options.lockDirectory)).toEqual([]);
  } finally {
    openOverride.mockReset();
  }
  await expect(withInstallTarget(paths, use, options)).resolves.toBe("ready");
});

test("refuses an unwritable canonical parent and releases the lock", async () => {
  const { paths, options, use } = await setup();
  const parent = join(paths.gameRoot, "resources");
  openOverride.mockImplementation((path, flags) => {
    if (flags === "wx" && String(path).startsWith(join(parent, ".geomodforge-"))) {
      return Promise.reject(Object.assign(new Error("access denied"), { code: "EACCES" }));
    }
  });
  try {
    expect(await withInstallTarget(paths, use, options)).toMatchObject({
      reason: "target-not-writable",
      path: expect.stringContaining(parent),
    });
    expect(await readdir(options.lockDirectory)).toEqual([]);
    expect(use).not.toHaveBeenCalled();
  } finally {
    openOverride.mockReset();
  }
});

test.each([
  "tasklist spawn failed",
  "tasklist timed out",
  "tasklist output overflow",
  "tasklist exited nonzero",
])("fails closed when %s", async (message) => {
  const { paths, options, use } = await setup();
  tasklistOverride.mockRejectedValueOnce(
    Object.assign(new Error(message), { killed: message.includes("timed out") }),
  );
  expect(
    await withInstallTarget(paths, use, { ...options, gameState: inspectGameState }),
  ).toMatchObject({
    reason: "game-state-unknown",
    detail: message,
  });
  expect(tasklistOverride.mock.lastCall?.[2]).toMatchObject({ timeout: 5_000 });
  expect(use).not.toHaveBeenCalled();
  expect(await readdir(options.lockDirectory)).toEqual([]);
});

test.each(["space probe", "final game query"])(
  "refuses an ASAR replaced during the %s",
  async (when) => {
    const { root, paths, options, use, floor } = await setup();
    const asar = join(paths.gameRoot, options.profile.asar.path);
    async function replaceAsar() {
      const bytes = await readFile(asar);
      await rename(asar, join(root, "previous.asar"));
      await writeFile(asar, bytes);
    }
    if (when === "space probe") {
      options.freeBytes.mockImplementationOnce(async () => {
        await replaceAsar();
        return floor;
      });
    } else {
      options.gameState.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
        await replaceAsar();
        return undefined;
      });
    }
    expect(await withInstallTarget(paths, use, options)).toMatchObject({
      reason: "input-changed",
      path: asar,
    });
    expect(use).not.toHaveBeenCalled();
    expect(await readdir(options.lockDirectory)).toEqual([]);
    await expect(withInstallTarget(paths, use, options)).resolves.toBe("ready");
  },
);

windows(
  "refuses a redirected default lock directory without writing to its destination",
  async () => {
    const { root, paths, use } = await setup();
    const base = join(root, "temp");
    const destination = join(root, "redirected");
    await mkdir(base);
    await mkdir(destination);
    await symlink(destination, join(base, "geomodforge-installer-locks"), "junction");
    expect(await withInstallerLock(paths.gameRoot, use, undefined, base)).toMatchObject({
      reason: "lock-unavailable",
    });
    expect(use).not.toHaveBeenCalled();
    expect(await readdir(destination)).toEqual([]);
  },
);

test("preserves a replacement at the probe path during cleanup", async () => {
  const { root, paths, options, use } = await setup();
  const probe = join(paths.gameRoot, "probe");
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  openOverride.mockImplementation(async (path, flags) => {
    const handle = await fs.open(path, flags);
    if (path === probe && flags === "wx") {
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        await rename(probe, join(root, "original-probe"));
        await writeFile(probe, "replacement");
      };
    }
    return handle;
  });
  try {
    expect(
      await withInstallTarget(paths, use, { ...options, probeName: () => "probe" }),
    ).toMatchObject({
      reason: "target-not-writable",
      path: probe,
    });
    expect(await readFile(probe, "utf8")).toBe("replacement");
    expect(use).not.toHaveBeenCalled();
    expect(await readdir(options.lockDirectory)).toEqual([]);
  } finally {
    openOverride.mockReset();
  }
});

test("refuses an in-place manifest edit during the final game query", async () => {
  const { paths, options, use } = await setup();
  options.gameState.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
    const manifest = await readFile(paths.manifestPath, "utf8");
    await writeFile(paths.manifestPath, manifest.replace('"buildid" "2"', '"buildid" "3"'));
    return undefined;
  });
  expect(await withInstallTarget(paths, use, options)).toMatchObject({
    reason: "input-changed",
    path: paths.manifestPath,
  });
  expect(options.gameState).toHaveBeenCalledTimes(2);
  expect(use).not.toHaveBeenCalled();
  expect(await readdir(options.lockDirectory)).toEqual([]);
});

test("refuses an unsupported host before touching the target or lock directory", async () => {
  const { paths, options, use } = await setup(false);
  const before = (await readdir(paths.gameRoot, { recursive: true })).sort();
  const candidates = [
    paths.manifestPath,
    ...[options.profile.executable, options.profile.asar, options.profile.looseWorker].map(
      (entry) => join(paths.gameRoot, entry.path),
    ),
  ];
  const originals = await Promise.all(candidates.map((path) => readFile(path)));
  vi.stubGlobal("process", Object.create(process, { platform: { value: "linux" } }));
  try {
    await expect(withInstallTarget(paths, use, options)).resolves.toMatchObject({
      reason: "unsupported-platform",
      path: paths.gameRoot,
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(openOverride).not.toHaveBeenCalled();
  expect(await Promise.all(candidates.map((path) => readFile(path)))).toEqual(originals);
  expect(use).not.toHaveBeenCalled();
  expect(options.gameState).not.toHaveBeenCalled();
  expect((await readdir(paths.gameRoot, { recursive: true })).sort()).toEqual(before);
  await expect(readdir(options.lockDirectory)).rejects.toMatchObject({ code: "ENOENT" });
});

const lockCases = [
  ["dual", "reports callback, close and unlink failures in lock release order (distinct causes)"],
  [
    "mutable",
    "reports callback, close and unlink failures in lock release order (same mutable cause)",
  ],
  ["format", "propagates a close formatter exception before guarded unlink"],
  ["stat", "retains a lock when owner stat and close both fail"],
  ["value", "preserves returned and metadata outcomes when lock release fails (returned)"],
  ["metadata", "preserves returned and metadata outcomes when lock release fails (metadata)"],
  ["replacement", "preserves a replacement lock after closing the acquired descriptor"],
] as const;

test.each(lockCases)("%s: %s", async (scenario) => {
  const { root, paths, options } = await setup();
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const lockDirectory = options.lockDirectory;
  const trace: string[] = [];
  const primary = new Error("callback fault");
  const closeFault = new Error("close fault");
  const formatFault = new Error("format fault");
  const sentinel = {};
  let path = "";
  openOverride.mockImplementation((candidate, flags) => {
    if (flags !== "wx" || dirname(candidate) !== lockDirectory || !candidate.endsWith(".lock"))
      return;
    path = candidate;
    return fs.open(candidate, flags).then((file) => {
      const close = file.close.bind(file);
      vi.spyOn(file, "close").mockImplementation(async () => {
        await close();
        trace.push("close");
        if (scenario === "format") {
          throw {
            toString() {
              trace.push("format");
              throw formatFault;
            },
          };
        }
        if (scenario === "replacement") {
          await fs.rename(path, join(root, "old-lock"));
          await fs.writeFile(path, "foreign");
          return;
        }
        if (scenario !== "metadata") throw closeFault;
      });
      if (scenario === "stat") {
        vi.spyOn(file, "stat").mockImplementation(async (opts) => {
          expect(opts).toEqual({ bigint: true });
          trace.push("stat");
          throw new Error("stat fault");
        });
      }
      const write = file.writeFile.bind(file);
      vi.spyOn(file, "writeFile").mockImplementation(async (bytes, opts) => {
        if (scenario === "metadata" || scenario === "stat") trace.push("metadata");
        if (scenario === "metadata") throw new Error("metadata fault");
        await write(bytes, opts);
      });
      return file;
    });
  });
  lstatOverride.mockImplementation((candidate, flags) => {
    if (candidate !== path) return;
    if (scenario !== "dual" && scenario !== "mutable") trace.push("lstat");
    expect(flags).toEqual({ bigint: true });
    return fs.lstat(candidate, flags);
  });
  unlinkOverride.mockImplementation((candidate) => {
    if (candidate !== path) return;
    trace.push("unlink");
    if (scenario === "mutable") {
      closeFault.message = "unlink fault";
      return Promise.reject(closeFault);
    }
    if (scenario === "metadata" || scenario === "dual")
      return Promise.reject(new Error("unlink fault"));
    return fs.unlink(candidate);
  });
  const result = withInstallerLock(
    paths.gameRoot,
    async () => {
      expect((await fs.lstat(path)).isFile()).toBe(true);
      trace.push("callback");
      if (scenario === "dual" || scenario === "mutable" || scenario === "format") throw primary;
      return sentinel;
    },
    lockDirectory,
  );

  if (scenario === "format") {
    await expect(result).rejects.toBe(formatFault);
    expect(trace).toEqual(["callback", "close", "format"]);
    expect(lstatOverride).not.toHaveBeenCalled();
    expect(unlinkOverride).not.toHaveBeenCalled();
    expect((await fs.lstat(path)).isFile()).toBe(true);
    return;
  }
  const actual = await result;
  const identityDetail = "File identity changed or could not be verified.";
  const expected = {
    dual: ["close fault\nunlink fault", { error: primary }, ["callback", "close", "unlink"]],
    mutable: ["close fault\nunlink fault", { error: primary }, ["callback", "close", "unlink"]],
    stat: [
      `close fault\n${identityDetail}`,
      { value: { status: "refused", reason: "lock-unavailable", path, detail: "stat fault" } },
      ["stat", "close", "lstat"],
    ],
    value: ["close fault", { value: sentinel }, ["callback", "close", "lstat", "unlink"]],
    metadata: [
      "unlink fault",
      { value: { status: "refused", reason: "lock-unavailable", path, detail: "metadata fault" } },
      ["metadata", "close", "lstat", "unlink"],
    ],
    replacement: [identityDetail, { value: sentinel }, ["callback", "close", "lstat"]],
  } as const;
  const [detail, outcome, expectedTrace] = expected[scenario];
  expect(actual).toStrictEqual({
    status: "refused",
    reason: "lock-release-failed",
    path,
    detail,
    outcome,
  });
  if (scenario === "dual" || scenario === "mutable") {
    expect(actual && "outcome" in actual && "error" in actual.outcome && actual.outcome.error).toBe(
      primary,
    );
    expect(lstatOverride).toHaveBeenCalledExactlyOnceWith(path, { bigint: true });
  }
  if (scenario === "value" || scenario === "replacement") {
    expect(actual && "outcome" in actual && "value" in actual.outcome && actual.outcome.value).toBe(
      sentinel,
    );
  }
  expect(trace).toEqual(expectedTrace);
  if (scenario === "stat" || scenario === "replacement")
    expect(unlinkOverride).not.toHaveBeenCalled();
  if (scenario === "value") await expect(fs.lstat(path)).rejects.toMatchObject({ code: "ENOENT" });
  else expect((await fs.lstat(path)).isFile()).toBe(true);
  if (scenario === "replacement") expect(await fs.readFile(path, "utf8")).toBe("foreign");
});
