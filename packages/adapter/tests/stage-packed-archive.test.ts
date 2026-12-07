import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractFile, getRawHeader, statFile } from "@electron/asar";
import { afterEach, expect, test, vi } from "vitest";
import { bindingCatalog, packedPaths, workerEntryPath } from "../src/binding-catalog.ts";
import { withInstallTarget, withStageDirectory } from "../src/install-transaction.ts";
import { stagePackedArchive } from "../src/stage-packed-archive.ts";
import { fixture } from "./fixtures/preflight-image.ts";

const { redirect, overrideOpen } = vi.hoisted(() => ({ redirect: vi.fn(), overrideOpen: vi.fn() }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    mkdtemp: (...args: Parameters<typeof fs.mkdtemp>) => redirect(...args) ?? fs.mkdtemp(...args),
    open: (...args: Parameters<typeof fs.open>) => overrideOpen(...args) ?? fs.open(...args),
  };
});

const windows = test.runIf(process.platform === "win32");
const roots: string[] = [];
afterEach(async () => {
  redirect.mockReset();
  overrideOpen.mockReset();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

async function setup(settings?: Parameters<typeof fixture>[1]) {
  const root = await mkdtemp(join(tmpdir(), "geomodkit-stage-test-"));
  roots.push(root);
  const { paths, profile } = await fixture(
    { gameRoot: join(root, "game"), manifestPath: join(root, "manifest.acf") },
    settings,
  );
  const options = {
    profile,
    lockDirectory: join(root, "locks"),
    gameState: async () => undefined,
    freeBytes: async () => 100_000_000n,
  };
  const archive = join(paths.gameRoot, profile.asar.path);
  async function inventory() {
    const names = (await readdir(paths.gameRoot, { recursive: true })).sort();
    const hashes = await Promise.all(
      [
        paths.manifestPath,
        archive,
        join(paths.gameRoot, profile.executable.path),
        join(paths.gameRoot, profile.looseWorker.path),
      ].map(async (path) => hash(await readFile(path))),
    );
    return { names, hashes };
  }
  const before = await inventory();
  async function unchanged(stage?: string, beforeLock = false) {
    const after = await inventory();
    if (stage) {
      const prefix = stage.slice(paths.gameRoot.length + 1);
      expect(
        after.names.filter((name) => name === prefix || name.startsWith(`${prefix}\\`)),
      ).toEqual([prefix, join(prefix, "app.asar")]);
      after.names = after.names.filter(
        (name) => name !== prefix && !name.startsWith(`${prefix}\\`),
      );
    }
    expect(after).toEqual(before);
    if (beforeLock) {
      await expect(readdir(options.lockDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    } else {
      expect(await readdir(options.lockDirectory)).toEqual([]);
    }
  }
  return { root, paths, options, archive, unchanged };
}

function verifyEntry(archive: string, path: string) {
  const bytes = extractFile(archive, path);
  const info = statFile(archive, path);
  if (!("size" in info) || !info.integrity) throw new Error("Missing file metadata.");
  expect(info.size).toBe(bytes.length);
  expect(info.integrity.algorithm).toBe("SHA256");
  expect(info.integrity.hash).toBe(hash(bytes));
  expect(info.integrity.blockSize).toBe(4 * 1024 * 1024);
  const blocks = [];
  for (let start = 0; start < bytes.length; start += info.integrity.blockSize) {
    blocks.push(hash(bytes.subarray(start, start + info.integrity.blockSize)));
  }
  expect(info.integrity.blocks).toEqual(blocks);
  return bytes;
}

windows(
  "independently resolves exact replacements and verifies archive and block hashes",
  async () => {
    const { root, paths, options, archive, unchanged } = await setup({ multiBlock: true });
    const result = await withInstallTarget(
      paths,
      (target) =>
        withStageDirectory(target, async (stage) => {
          const staged = await stagePackedArchive(target, stage);
          if ("status" in staged) throw new Error(JSON.stringify(staged));
          const stagedBytes = await readFile(staged.path);
          const raw = getRawHeader(staged.path);
          expect((await stat(stage.path, { bigint: true })).dev).toBe(target.asarSnapshot.dev);
          expect(staged.sizeBytes).toBe(stagedBytes.length);
          expect(staged.sha256).toBe(hash(stagedBytes));
          expect(staged.headerJsonSha256).toBe(hash(raw.headerString));
          expect(getRawHeader(archive).headerString).not.toBe(raw.headerString);
          for (const [index, name, tag] of [
            [0, "main-game-window", "main"],
            [1, "preload-desktop", "preload"],
            [2, "renderer-shell", "renderer"],
          ] as const) {
            const path = packedPaths[index];
            const source = extractFile(archive, path);
            const binding = bindingCatalog.find((entry) => entry.name === name);
            if (!binding) throw new Error("Missing fixture binding.");
            const start = source.indexOf(binding.literal);
            expect(start).toBeGreaterThanOrEqual(0);
            const expected = Buffer.concat([
              source.subarray(0, start),
              Buffer.from(`/* geomodkit-stage-${tag} */`),
              source.subarray(start),
            ]);
            expect(verifyEntry(staged.path, path).equals(expected)).toBe(true);
          }
          const renderer = statFile(staged.path, packedPaths[2]);
          expect(renderer).toMatchObject({
            integrity: { blocks: [expect.any(String), expect.any(String)] },
          });
          expect(extractFile(staged.path, "unrelated.txt")).toEqual(
            extractFile(archive, "unrelated.txt"),
          );
          expect(statFile(staged.path, workerEntryPath)).toEqual(
            statFile(archive, workerEntryPath),
          );
          const original = await readFile(archive);
          const dataStart = getRawHeader(archive).headerSize + 8;
          const stagedStart = raw.headerSize + 8;
          expect(
            stagedBytes
              .subarray(stagedStart, stagedStart + original.length - dataStart)
              .equals(original.subarray(dataStart)),
          ).toBe(true);

          const first = statFile(staged.path, packedPaths[0]);
          if (!("offset" in first) || !first.integrity) throw new Error("Missing packed metadata.");
          const tamperedData = Buffer.from(stagedBytes);
          tamperedData[stagedStart + Number(first.offset)] ^= 1;
          const tamperedBlocks = Buffer.from(stagedBytes);
          const blockHash = first.integrity.blocks[0];
          const index = raw.headerString.indexOf(`"blocks":["${blockHash}`) + '"blocks":["'.length;
          const byteIndex = 16 + Buffer.byteLength(raw.headerString.slice(0, index));
          tamperedBlocks[byteIndex] = blockHash[0] === "0" ? 49 : 48;
          for (const [name, bytes] of [
            ["data", tamperedData],
            ["block", tamperedBlocks],
          ] as const) {
            const corrupted = join(root, `${name}.asar`);
            await writeFile(corrupted, bytes);
            expect(extractFile(corrupted, packedPaths[0]).length).toBe(first.size);
            expect(() => verifyEntry(corrupted, packedPaths[0])).toThrow();
          }
          return "verified";
        }),
      options,
    );
    expect(result).toBe("verified");
    await unchanged();
  },
);

windows.each([0, 2] as const)(
  "rejects selected binding count %s before staging",
  async (selectedCount) => {
    const { paths, options, unchanged } = await setup({ selectedCount });
    const use = vi.fn(async () => undefined);
    expect(await withInstallTarget(paths, use, options)).toMatchObject({
      reason: "binding-cardinality",
      binding: "main-game-window",
      observed: selectedCount,
    });
    expect(use).not.toHaveBeenCalled();
    await unchanged(undefined, true);
  },
);

windows("refuses a redirected directory before stage artifact I/O", async () => {
  const { root, paths, options, unchanged } = await setup();
  const destination = join(root, "destination");
  const redirected = join(paths.gameRoot, "redirect");
  await mkdir(destination);
  await writeFile(join(destination, "sentinel"), "keep");
  redirect.mockImplementationOnce(async () => {
    await symlink(destination, redirected, "junction");
    return redirected;
  });
  const use = vi.fn(async () => undefined);
  expect(
    await withInstallTarget(paths, (target) => withStageDirectory(target, use), options),
  ).toMatchObject({
    reason: "input-changed",
    operation: "verify stage directory",
    path: redirected,
  });
  expect(use).not.toHaveBeenCalled();
  expect(await readdir(destination)).toEqual(["sentinel"]);
  expect(await readFile(join(destination, "sentinel"), "utf8")).toBe("keep");
  await rm(redirected);
  await unchanged();
});

windows.each(["collision", "replacement"])("preserves a stage basename %s", async (scenario) => {
  const { root, paths, options, unchanged } = await setup();
  let stagePath = "";
  const replacement = join(root, "replacement");
  await writeFile(replacement, "keep");
  const result = await withInstallTarget(
    paths,
    (target) =>
      withStageDirectory(target, async (stage) => {
        stagePath = stage.path;
        const output = join(stage.path, "app.asar");
        if (scenario === "collision") await rename(replacement, output);
        const staged = await stagePackedArchive(target, stage);
        if (scenario === "replacement") {
          if ("status" in staged) throw new Error(JSON.stringify(staged));
          await rename(output, join(root, "original-stage"));
          await rename(replacement, output);
        }
        return staged;
      }),
    options,
  );
  expect(result).toMatchObject({
    reason: "stage-cleanup-failed",
    ...(scenario === "collision"
      ? {
          outcome: {
            reason: "stage-failed",
            operation: "create stage file",
            detail: expect.stringContaining("EEXIST"),
          },
        }
      : { detail: expect.stringContaining("File identity changed") }),
  });
  expect(await readFile(join(stagePath, "app.asar"), "utf8")).toBe("keep");
  await unchanged(stagePath);
});

windows("cleans an owned partial stage after ENOSPC and permits retry", async () => {
  const { paths, options, unchanged, archive } = await setup();
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const primary = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  const writerCause = new Error("writer close");
  const sourceCause = new Error("source close");
  let stagedPath = "";
  overrideOpen.mockImplementation((path, flags) => {
    if (path === archive && flags === "r") {
      return actual.open(path, flags).then((handle) => {
        const close = handle.close.bind(handle);
        vi.spyOn(handle, "close").mockImplementationOnce(async () => {
          await close();
          throw sourceCause;
        });
        return handle;
      });
    }
    if (flags === "wx" && String(path).endsWith("app.asar")) {
      stagedPath = path;
      return actual.open(path, flags).then((handle) => {
        const close = handle.close.bind(handle);
        vi.spyOn(handle, "close").mockImplementationOnce(async () => {
          await close();
          throw writerCause;
        });
        const write = handle.write.bind(handle);
        vi.spyOn(handle, "write").mockImplementationOnce(async () => {
          await write(Buffer.from("partial"), 0, 7, 0);
          throw primary;
        });
        return handle;
      });
    }
  });
  const run = () =>
    withInstallTarget(
      paths,
      (target) => withStageDirectory(target, (stage) => stagePackedArchive(target, stage)),
      options,
    );
  const outcome = await run();
  expect("cause" in outcome && outcome.cause).toBe(primary);
  expect(outcome).toMatchObject({
    reason: "stage-failed",
    operation: "write stage file",
    detail: "ENOSPC",
    path: stagedPath,
    closeFailures: [
      { operation: "close stage file", path: stagedPath, cause: writerCause },
      { operation: "close locked archive", path: archive, cause: sourceCause },
    ],
  });
  await unchanged();
  overrideOpen.mockReset();
  expect(await run()).toMatchObject({ sha256: expect.any(String) });
  await unchanged();
});

windows("cleans concurrent stage files using their own creation identities", async () => {
  const { paths, options, unchanged } = await setup();
  let stagePath = "";
  const result = await withInstallTarget(
    paths,
    (target) =>
      withStageDirectory(target, async (stage) => {
        stagePath = stage.path;
        const [archive, worker] = await Promise.all([
          stage.openStageFile("app.asar"),
          stage.openStageFile("worker.js"),
        ]);
        await Promise.all([archive.writeFile("archive"), worker.writeFile("worker")]);
        expect(await readFile(join(stage.path, "app.asar"), "utf8")).toBe("archive");
        expect(await readFile(join(stage.path, "worker.js"), "utf8")).toBe("worker");
        return "done";
      }),
    options,
  );
  expect(result).toBe("done");
  await expect(stat(stagePath)).rejects.toMatchObject({ code: "ENOENT" });
  await unchanged();
});

windows("refuses a redirect between directory validation and exclusive creation", async () => {
  const { root, paths, options, unchanged } = await setup();
  const destination = join(root, "destination");
  const originalDirectory = join(root, "original-stage-directory");
  await mkdir(destination);
  await writeFile(join(destination, "sentinel"), "keep");
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  let stagePath = "";
  let createdSize: number | undefined;
  const writeAttempt = vi.fn();
  overrideOpen.mockImplementation((path, flags) => {
    if (flags !== "wx" || path !== join(stagePath, "app.asar")) return;
    return (async () => {
      await rename(stagePath, originalDirectory);
      await symlink(destination, stagePath, "junction");
      const handle = await actual.open(path, flags);
      createdSize = (await handle.stat()).size;
      vi.spyOn(handle, "write").mockImplementation(writeAttempt);
      return handle;
    })();
  });
  const result = await withInstallTarget(
    paths,
    (target) =>
      withStageDirectory(target, async (stage) => {
        stagePath = stage.path;
        return stagePackedArchive(target, stage);
      }),
    options,
  );
  expect(result).toMatchObject({
    reason: "stage-cleanup-failed",
    outcome: {
      reason: "input-changed",
      operation: "verify stage directory",
      detail: expect.stringContaining("redirected"),
    },
  });
  expect(createdSize).toBe(0);
  expect(writeAttempt).not.toHaveBeenCalled();
  expect(await readdir(destination)).toEqual(["sentinel"]);
  expect(await readFile(join(destination, "sentinel"), "utf8")).toBe("keep");
  expect(await readdir(originalDirectory)).toEqual([]);
  await rm(stagePath);
  await unchanged();
});

windows.each(["close", "stat output"] as const)(
  "retains the cause of a staged file %s fault",
  async (fault) => {
    const { paths, options, unchanged: cleaned } = await setup();
    const run = <T>(use: Parameters<typeof withInstallTarget<T>>[1]) =>
      withInstallTarget(paths, use, options);
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const cause = Object.assign(new Error(fault), {
      code: "EIO",
    });
    let stagedPath = "";
    const outcome = await run((target) =>
      withStageDirectory(target, async (stage) => {
        stagedPath = join(stage.path, "app.asar");
        overrideOpen.mockImplementation(async (...args: Parameters<typeof actual.open>) => {
          if (args[0] !== stagedPath) return actual.open(...args);
          const file = await actual.open(...args);
          if (fault === "stat output" && args[1] === "wx") {
            const stat = file.stat.bind(file);
            vi.spyOn(file, "stat").mockImplementationOnce(stat).mockRejectedValueOnce(cause);
          }
          if (fault === "close" && args[1] === "r") {
            const close = file.close.bind(file);
            vi.spyOn(file, "close").mockImplementationOnce(async () => {
              await close();
              throw cause;
            });
          }
          return file;
        });
        return stagePackedArchive(target, stage);
      }),
    );
    const operation = { close: "close verified stage file", "stat output": "stat stage file" }[
      fault
    ];
    expect(outcome).toMatchObject({ reason: "stage-failed", operation, path: stagedPath });
    expect("cause" in outcome && outcome.cause).toBe(cause);
    expect(outcome).not.toHaveProperty("closeFailures");
    await cleaned();
  },
);

windows.each([
  ["open", "EIO", "open locked archive", "stage-failed"],
  ["stat", "ENOENT", "stat locked archive", "input-changed"],
  ["stream", "EIO", "read locked archive", "stage-failed"],
] as const)(
  "attributes an archive %s failure to the source",
  async (fault, code, operation, reason) => {
    const { paths, options, archive, unchanged } = await setup();
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const cause = Object.assign(new Error(code), { code });
    const close = vi.fn();
    let write: ReturnType<typeof vi.spyOn> | undefined;
    const outcome = await withInstallTarget(
      paths,
      (target) =>
        withStageDirectory(target, (stage) => {
          overrideOpen.mockImplementation(async (...args: Parameters<typeof actual.open>) => {
            if (
              fault === "stream" &&
              args[0] === join(stage.path, "app.asar") &&
              args[1] === "wx"
            ) {
              const output = await actual.open(...args);
              write = vi.spyOn(output, "write");
              return output;
            }
            if (args[0] !== archive || args[1] !== "r") return actual.open(...args);
            if (fault === "open") throw cause;
            const file = await actual.open(...args);
            const closeFile = file.close.bind(file);
            vi.spyOn(file, "close").mockImplementationOnce(async () => {
              await closeFile();
              close();
            });
            if (fault === "stat") vi.spyOn(file, "stat").mockRejectedValueOnce(cause);
            if (fault === "stream")
              vi.spyOn(file, "createReadStream").mockImplementationOnce(
                () =>
                  ({
                    async *[Symbol.asyncIterator]() {
                      yield Buffer.from("chunk");
                      expect(write).toHaveBeenCalledTimes(2);
                      throw cause;
                    },
                  }) as ReturnType<typeof file.createReadStream>,
              );
            return file;
          });
          return stagePackedArchive(target, stage);
        }),
      options,
    );
    expect(outcome).toMatchObject({ reason, operation, path: archive });
    expect("cause" in outcome && outcome.cause).toBe(cause);
    expect(close).toHaveBeenCalledTimes(fault === "open" ? 0 : 1);
    await unchanged();
  },
);

windows("unwraps an exclusive-create failure caught outside a stager", async () => {
  const { paths, options, unchanged } = await setup();
  const cause = Object.assign(new Error("collision"), { code: "EEXIST" });
  let artifact = "";
  const outcome = await withInstallTarget(
    paths,
    (target) =>
      withStageDirectory(target, async (stage) => {
        artifact = join(stage.path, "collision.bin");
        overrideOpen.mockImplementation((path, flags) => {
          if (path === artifact && flags === "wx") throw cause;
        });
        return stage.openStageFile("collision.bin");
      }),
    options,
  );
  expect(outcome).toMatchObject({
    reason: "stage-failed",
    operation: "create stage file",
    path: artifact,
  });
  expect("cause" in outcome && outcome.cause).toBe(cause);
  await unchanged();
});
