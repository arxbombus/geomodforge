import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { expect, vi } from "vitest";
import { refusal } from "../../../src/transaction/installer-lock.ts";
import { publishInstallTransaction } from "../../../src/transaction/publish-install-transaction.ts";
import {
  createMacInstallImage,
  newAsar,
  newMacExecutable,
  newMacPlist,
  newMacSeal,
  newWindowsExecutable,
  newWorker,
} from "../../release/fixtures/durable-format-image.ts";
import { fixture } from "../../release/fixtures/preflight-image.ts";
import { hash, type profileName, wire } from "./durable-format-bytes.ts";

const hooks = vi.hoisted(() => ({
  observe: vi.fn<(operation: string, ...args: unknown[]) => void>(),
  directory: vi.fn<(prefix: string) => Promise<string> | undefined>(),
  project: vi.fn<(metadata: import("node:fs").BigIntStats, mode?: number) => number | undefined>(),
  command:
    vi.fn<(command: string, args: string[]) => Promise<{ stdout: string; stderr: string }>>(),
}));

vi.mock("node:fs", async (original) => {
  const native = await original<typeof import("node:fs")>();
  const realpath = Object.assign(
    (...args: Parameters<typeof native.realpath>) => {
      hooks.observe("callback realpath", args[0]);
      return native.realpath(...args);
    },
    {
      native: (...args: Parameters<typeof native.realpath.native>) => {
        hooks.observe("native realpath", args[0]);
        return native.realpath.native(...args);
      },
    },
  );
  return {
    ...native,
    realpath,
    createReadStream: (...args: Parameters<typeof native.createReadStream>) => {
      hooks.observe("createReadStream", ...args);
      return native.createReadStream(...args);
    },
  };
});

vi.mock("node:child_process", async (original) => {
  const child = await original<typeof import("node:child_process")>();
  const { promisify } = await import("node:util");
  const execFile = Object.assign(
    (...args: Parameters<typeof child.execFile>) => child.execFile(...args),
    {
      [promisify.custom]: (command: string, args: string[]) => hooks.command(command, args),
    },
  );
  return { ...child, execFile };
});

vi.mock("../../../src/platform/install-platform.ts", async (original) => {
  const platform = await original<typeof import("../../../src/platform/install-platform.ts")>();
  return {
    selectInstallPlatform: () =>
      platform.selectInstallPlatform() ?? {
        inspectGameState: () => {
          throw new Error("Expected the fixture game-state callback");
        },
      },
  };
});

vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof fs>();
  const applyProjection = (
    metadata: import("node:fs").Stats | import("node:fs").BigIntStats,
    identity: import("node:fs").BigIntStats,
  ) => {
    const mode = hooks.project(identity);
    if (mode !== undefined) {
      metadata.mode =
        typeof metadata.mode === "bigint"
          ? (metadata.mode & ~0o7777n) | BigInt(mode)
          : (metadata.mode & ~0o7777) | mode;
    }
    return metadata;
  };
  const observeStat =
    (name: "stat" | "lstat", method: typeof actual.stat) =>
    async (...args: Parameters<typeof actual.stat>) => {
      hooks.observe(name, ...args);
      const metadata = await method(...args);
      if (metadata && process.platform === "win32") {
        applyProjection(metadata, await method(args[0], { bigint: true }));
      }
      return metadata;
    };
  return {
    ...actual,
    stat: observeStat("stat", actual.stat),
    lstat: observeStat("lstat", actual.lstat),
    mkdtemp: (prefix: string) => hooks.directory(prefix) ?? actual.mkdtemp(prefix),
    realpath: (...args: Parameters<typeof actual.realpath>) => {
      hooks.observe("realpath", ...args);
      return actual.realpath(...args);
    },
    readFile: (...args: Parameters<typeof actual.readFile>) => {
      hooks.observe("readFile", ...args);
      return actual.readFile(...args);
    },
    statfs: (...args: Parameters<typeof actual.statfs>) => {
      hooks.observe("statfs", ...args);
      return actual.statfs(...args);
    },
    readlink: (...args: Parameters<typeof actual.readlink>) => {
      hooks.observe("readlink", ...args);
      return actual.readlink(...args);
    },
    readdir: (...args: Parameters<typeof actual.readdir>) => {
      hooks.observe("readdir", ...args);
      return actual.readdir(...args);
    },
    rename: (...args: Parameters<typeof actual.rename>) => {
      hooks.observe("rename", ...args);
      return actual.rename(...args);
    },
    unlink: (...args: Parameters<typeof actual.unlink>) => {
      hooks.observe("unlink", ...args);
      return actual.unlink(...args);
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      hooks.observe("open", ...args);
      const handle = await actual.open(...args);
      const stat = handle.stat.bind(handle);
      const chmod = handle.chmod.bind(handle);
      const read = handle.read.bind(handle);
      const readFile = handle.readFile.bind(handle);
      handle.readFile = ((...options: Parameters<typeof readFile>) => {
        hooks.observe("handle readFile", args[0]);
        return readFile(...options);
      }) as typeof handle.readFile;
      handle.stat = (async (options?: { bigint?: boolean }) => {
        hooks.observe("handle stat", args[0]);
        const metadata = await stat(options);
        return metadata && process.platform === "win32"
          ? applyProjection(metadata, await stat({ bigint: true }))
          : metadata;
      }) as typeof handle.stat;
      handle.chmod = async (mode) => {
        hooks.observe("handle chmod", args[0], mode);
        if (
          process.platform === "win32" &&
          hooks.project(
            await stat({ bigint: true }),
            typeof mode === "string" ? Number.parseInt(mode, 8) : mode,
          ) !== undefined
        )
          return;
        await chmod(mode);
      };
      handle.read = ((...readArgs: Parameters<typeof read>) => {
        hooks.observe("handle read", args[0]);
        return read(...readArgs);
      }) as typeof handle.read;
      return handle;
    },
  };
});

export async function chmod(path: string, mode: number) {
  const handle = await fs.open(path, "r");
  try {
    await handle.chmod(mode);
  } finally {
    await handle.close();
  }
}

async function setup(root: string, platform: profileName) {
  const paths = { gameRoot: join(root, "game"), manifestPath: join(root, "manifest.acf") };
  const mac = platform === "macos";
  const { profile } = mac ? await createMacInstallImage(root) : await fixture(paths);
  expect(await fs.readFile(paths.manifestPath)).toEqual(
    Buffer.from(
      mac
        ? '"AppState" { "appid" "1" "buildid" "2" "installdir" "Geoplanetical" }'
        : '"AppState" { "appid" "1" "buildid" "2" }',
    ),
  );
  const gameRoot = await fs.realpath(paths.gameRoot);
  const identity = await fs.stat(gameRoot, { bigint: true });
  const format = wire(platform, {
    path: gameRoot,
    dev: String(identity.dev),
    ino: String(identity.ino),
  });
  const directory = join(gameRoot, format.transactionId);
  const journalPath = join(directory, "journal.json");
  const receiptPath = join(directory, "receipt.json");
  const archivePath = join(directory, "recovered-journal.json");
  const lockDirectory = join(root, "locks");
  const sentinel = join(gameRoot, "unrelated-sentinel");
  await fs.writeFile(sentinel, "survives");
  const trace: unknown[][] = [];
  hooks.observe.mockImplementation((operation, ...args) => {
    if (
      operation === "sample" ||
      args.some((arg) => typeof arg === "string" && arg.startsWith(root + sep))
    ) {
      trace.push([operation, ...args]);
    }
  });
  hooks.directory.mockImplementation((prefix) =>
    prefix === join(gameRoot, ".geomodforge-transaction-")
      ? fs.mkdir(directory, { mode: 0o700 }).then(() => directory)
      : undefined,
  );
  const projected = new Map<string, number>();
  if (mac && process.platform === "win32") {
    hooks.project.mockImplementation((metadata, mode) => {
      const key = `${metadata.dev}:${metadata.ino}`;
      if (mode !== undefined) projected.set(key, mode);
      return projected.get(key);
    });
  }

  const rows = await Promise.all(
    format.targets.map(async (row) => {
      const target = join(gameRoot, row.targetPath);
      const backup = join(gameRoot, row.backupPath);
      const stage = join(gameRoot, row.stagePath);
      const original = await fs.readFile(target);
      const next = {
        executable: mac ? newMacExecutable : newWindowsExecutable,
        seal: newMacSeal,
        plist: newMacPlist,
        asar: newAsar,
        worker: newWorker(original),
      }[row.role];
      if (!next) throw new Error(`Unexpected reference role ${row.role}`);
      for (const [bytes, fingerprint] of [
        [original, row.old],
        [next, row.new],
      ] as const) {
        expect(bytes.length).toBe(fingerprint.sizeBytes);
        expect(hash(bytes)).toBe(fingerprint.sha256);
      }
      if (row.old.mode !== undefined) await chmod(target, row.old.mode);
      return { ...row, target, backup, stage, original, next };
    }),
  );

  const bundle = join(gameRoot, "Geoplanetical.app");
  let privateBundle: string | undefined;
  hooks.command.mockImplementation(async (command, args) => {
    expect(mac).toBe(true);
    if (command === "/usr/bin/ditto") {
      const destination = args[1];
      expect(destination).toBeDefined();
      if (!destination) throw new Error("Missing ditto destination");
      expect(args).toEqual([bundle, destination]);
      expect(dirname(dirname(destination))).toBe(directory);
      expect(basename(dirname(destination))).toMatch(/^signing-/);
      expect(basename(destination)).toBe("Geoplanetical.app");
      await fs.cp(bundle, destination, { recursive: true });
      privateBundle = destination;
    } else {
      expect(command).toBe("/usr/bin/codesign");
      if (args[0] === "--force") {
        expect(privateBundle).toBeDefined();
        expect(args).toEqual(["--force", "--sign", "-", privateBundle]);
        for (const row of rows.filter(({ role }) => role === "executable" || role === "seal")) {
          await fs.writeFile(join(dirname(privateBundle ?? ""), row.targetPath), row.next);
        }
      } else {
        const verified = args.at(-1);
        expect([bundle, privateBundle]).toContain(verified);
        expect(args).toEqual(["--verify", "--deep", "--strict", verified]);
        hooks.observe("signature verify", verified);
      }
    }
    return { stdout: "", stderr: "" };
  });
  const install = (stopAt?: number) => {
    trace.length = 0;
    let samples = 0;
    return publishInstallTransaction(paths, {
      profile,
      lockDirectory,
      freeBytes: async () => 1n << 40n,
      gameState: async (executable) => {
        hooks.observe("sample", ++samples);
        return samples === stopAt
          ? refusal("game-running", executable, "Synthetic running process.")
          : undefined;
      },
    });
  };
  return {
    ...format,
    root,
    gameRoot,
    rows,
    directory,
    journalPath,
    receiptPath,
    archivePath,
    lockDirectory,
    sentinel,
    trace,
    install,
  };
}

export type specimen = Awaited<ReturnType<typeof setup>>;

export async function withSpecimen(platform: profileName, run: (image: specimen) => Promise<void>) {
  const root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), "geomodforge-format-"));
  try {
    await run(await setup(root, platform));
  } finally {
    vi.resetAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  }
}
