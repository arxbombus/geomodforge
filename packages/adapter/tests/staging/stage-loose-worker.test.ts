import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { bindingCatalog, workerEntryPath } from "../../src/release/binding-catalog.ts";
import { readWorker } from "../../src/release/binding-sources.ts";
import { InputMismatch } from "../../src/shared/install-errors.ts";
import { stageLooseWorker } from "../../src/staging/stage-loose-worker.ts";
import { workerStagePayload } from "../../src/staging/worker-stage-payload.ts";
import {
  withInstallTarget,
  withStageDirectory,
} from "../../src/transaction/install-transaction.ts";
import { checkedFixture, fixture } from "../release/fixtures/preflight-image.ts";

const overrideOpen = vi.hoisted(() => vi.fn());
vi.mock(import("../../src/release/binding-sources.ts"), async (original) => {
  const sources = await original();
  return { ...sources, readWorker: vi.fn(sources.readWorker) };
});
vi.mock("../../src/staging/worker-stage-payload.ts", { spy: true });
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: (...args: Parameters<typeof fs.open>) => overrideOpen(...args) ?? fs.open(...args),
  };
});

const windows = test.runIf(process.platform === "win32");
const roots: string[] = [];
afterEach(async () => {
  overrideOpen.mockReset();
  vi.mocked(workerStagePayload).mockReset();
  vi.mocked(readWorker).mockReset();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const payload = Buffer.from("/* geomodkit-worker-stage-placeholder */");
const blockSize = 4194304;
const name = "simulation-worker.bundle.js";
const boot = bindingCatalog.find(({ name }) => name === "worker-campaign-boot")?.literal ?? "";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function setup(
  transformWorker?: (bytes: Buffer) => Buffer,
  portable = process.platform !== "win32",
) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodkit-loose-stage-"));
  roots.push(root);
  const { paths, profile } = await fixture(
    { gameRoot: join(root, "game"), manifestPath: join(root, "manifest.acf") },
    transformWorker ? { transformWorker } : {},
  );
  const lockDirectory = join(root, "locks");
  const options = {
    profile,
    lockDirectory,
    gameState: async () => undefined,
    freeBytes: async () => 100_000_000n,
  };
  const worker = join(paths.gameRoot, profile.looseWorker.path);
  const bytes = await readFile(worker);
  const inputs = [
    worker,
    join(paths.gameRoot, profile.asar.path),
    join(paths.gameRoot, profile.executable.path),
  ];
  const hashes = () => Promise.all(inputs.map(async (path) => hash(await readFile(path))));
  const before = await hashes();
  const run = async <T>(use: Parameters<typeof withInstallTarget<T>>[1]) =>
    portable
      ? use(await checkedFixture(paths, profile), async () => undefined)
      : withInstallTarget(paths, use, options);
  async function cleaned(workerBytes = bytes) {
    expect(await hashes()).toEqual([hash(workerBytes), ...before.slice(1)]);
    expect(
      (await readdir(paths.gameRoot)).filter((entry) => entry.startsWith(".geomodkit-stage-")),
    ).toEqual([]);
    if (portable) await expect(readdir(lockDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    else expect(await readdir(lockDirectory)).toEqual([]);
  }

  return { root, bytes, worker, run, cleaned, hashes, before };
}

test("verifies the splice and ordered block integrity while retaining the original inputs", async () => {
  const { run, bytes, cleaned, hashes, before, worker } = await setup(
    (bindings) =>
      Buffer.concat([Buffer.alloc(blockSize, 65), Buffer.alloc(blockSize, 66), bindings]),
    true,
  );
  const offset = bytes.indexOf(boot);
  expect(offset).toBeGreaterThanOrEqual(2 * blockSize);
  expect(
    await run((target) =>
      withStageDirectory(target, async (stage) => {
        const staged = await stageLooseWorker(target, stage);
        if ("status" in staged) throw new Error(JSON.stringify(staged));
        const actual = await readFile(staged.path);
        const expected = Buffer.concat([
          bytes.subarray(0, offset),
          payload,
          bytes.subarray(offset),
        ]);
        expect(actual.equals(expected)).toBe(true);
        expect(staged).toMatchObject({
          path: join(stage.path, name),
          targetPath: worker,
          workerEntryPath,
          originalSizeBytes: bytes.length,
          originalSha256: hash(bytes),
          payloadOffset: offset,
          payloadSizeBytes: payload.length,
          payloadSha256: hash(actual.subarray(offset, offset + payload.length)),
          sizeBytes: expected.length,
          sha256: hash(actual),
          integrity: {
            algorithm: "SHA256",
            hash: hash(actual),
            blockSize,
            blocks: [
              hash(actual.subarray(0, blockSize)),
              hash(actual.subarray(blockSize, 2 * blockSize)),
              hash(actual.subarray(2 * blockSize)),
            ],
          },
        });
        expect(await hashes()).toEqual(before);
        return "verified";
      }),
    ),
  ).toBe("verified");
  await cleaned();
});

test("rejects an appended byte before opening the stage", async () => {
  const { run, bytes, worker, cleaned } = await setup();
  const appended = Buffer.concat([bytes, Buffer.from("!")]);
  expect(
    await run((target) =>
      withStageDirectory(target, async (stage) => {
        await writeFile(worker, appended);
        const openStageFile = vi.fn(stage.openStageFile);
        const result = await stageLooseWorker(target, { ...stage, openStageFile });
        expect(openStageFile).not.toHaveBeenCalled();
        return result;
      }),
    ),
  ).toMatchObject({ reason: "input-changed", path: worker });
  await cleaned(appended);
});

test("preserves a replacement at the worker path after stage verification", async () => {
  const { root, run, worker, cleaned } = await setup();
  const replacement = Buffer.from("replacement");
  expect(
    await run((target) =>
      withStageDirectory(target, async (stage) => {
        let checks = 0;
        return stageLooseWorker(target, {
          ...stage,
          async verifyDirectory() {
            await stage.verifyDirectory();
            if (++checks === 2) {
              await rename(worker, join(root, "original-worker"));
              await writeFile(worker, replacement);
            }
          },
        });
      }),
    ),
  ).toMatchObject({ reason: "input-changed", path: worker });
  await cleaned(replacement);
});

test("rejects a same-length change to the payload and permits retry", async () => {
  const { run, worker, cleaned } = await setup();
  const changed = Buffer.from(payload);
  changed.writeUInt8(changed.readUInt8(3) ^ 1, 3);
  vi.mocked(workerStagePayload).mockReturnValueOnce(changed);
  expect(
    await run((target) =>
      withStageDirectory(target, async (stage) => {
        const openStageFile = vi.fn(stage.openStageFile);
        const result = await stageLooseWorker(target, { ...stage, openStageFile });
        expect(openStageFile).not.toHaveBeenCalled();
        return result;
      }),
    ),
  ).toMatchObject({
    reason: "stage-failed",
    path: worker,
    expected: hash(payload),
    observed: hash(changed),
    cause: expect.any(Error),
  });
  await cleaned();
  expect(
    await run((target) => withStageDirectory(target, (stage) => stageLooseWorker(target, stage))),
  ).toMatchObject({ integrity: { algorithm: "SHA256" } });
  await cleaned();
});

windows("refuses a duplicate worker binding before the staging callback", async () => {
  const { run, hashes, before } = await setup((bytes) => Buffer.concat([bytes, Buffer.from(boot)]));
  const use = vi.fn(async () => undefined);
  expect(await run(use)).toMatchObject({
    reason: "binding-cardinality",
    binding: "worker-campaign-boot",
    observed: 2,
  });
  expect(use).not.toHaveBeenCalled();
  expect(await hashes()).toEqual(before);
});

test.each(["payload", "whole file", "payload plus close failure"])(
  "rejects a readback fault in the %s hash",
  async (kind) => {
    const { run, bytes, cleaned } = await setup();
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let path = "";
    const closeCause = new Error("injected verifier close failure");
    let expected = "";
    let observed = "";
    const result = await run((target) =>
      withStageDirectory(target, async (stage) => {
        const stagedPath = join(stage.path, name);
        path = stagedPath;
        overrideOpen.mockImplementation((path, flags) => {
          if (path !== stagedPath || flags !== "r") return;
          return (async () => {
            const corrupted = await readFile(stagedPath);
            const bootOffset = bytes.indexOf(boot);
            const offset = kind === "whole file" ? corrupted.length - 1 : bootOffset;
            const digest = () =>
              hash(
                kind === "whole file"
                  ? corrupted
                  : corrupted.subarray(bootOffset, bootOffset + payload.length),
              );
            expected = digest();
            corrupted.writeUInt8(corrupted.readUInt8(offset) ^ 1, offset);
            observed = digest();
            await writeFile(stagedPath, corrupted);
            const verifier = await actual.open(stagedPath, "r");
            if (kind === "payload plus close failure") {
              const close = verifier.close.bind(verifier);
              vi.spyOn(verifier, "close").mockImplementationOnce(async () => {
                await close();
                throw closeCause;
              });
            }
            return verifier;
          })();
        });
        return stageLooseWorker(target, stage);
      }),
    );
    expect(result).toMatchObject({
      reason: "stage-failed",
      operation: "verify stage file",
      detail:
        kind === "whole file"
          ? "staged worker hash mismatch"
          : "staged worker payload hash mismatch",
      path,
      expected,
      observed,
    });
    expect(observed).not.toBe(expected);
    if (kind === "payload plus close failure") {
      expect(result).toMatchObject({
        closeFailures: [{ operation: "close stage verifier", path, cause: closeCause }],
      });
    }
    await cleaned();
  },
);

test.each(["EACCES", "EIO", "ENOENT"] as const)("classifies locked worker %s", async (code) => {
  const { run, worker, cleaned } = await setup();
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const cause = Object.assign(new Error(`worker access ${code}`), { code });
  const outcome = await run((target) =>
    withStageDirectory(target, async (stage) => {
      overrideOpen.mockImplementation(async (...args: Parameters<typeof actual.open>) => {
        if (args[0] !== worker || args[1] !== "r") return actual.open(...args);
        if (code !== "EIO") throw cause;
        const file = await actual.open(...args);
        const stat = file.stat.bind(file);
        vi.spyOn(file, "stat").mockImplementationOnce(stat).mockRejectedValueOnce(cause);
        return file;
      });
      return stageLooseWorker(target, stage);
    }),
  );
  expect(outcome).toMatchObject({
    reason: code === "ENOENT" ? "input-changed" : "stage-failed",
    operation: code === "EIO" ? "recheck locked worker" : "open locked worker",
    path: worker,
    detail: cause.message,
  });
  expect("cause" in outcome && outcome.cause).toBe(cause);
  await cleaned();
});

test("reports locked worker digest drift when its stat is unchanged", async () => {
  const { run, worker, bytes, cleaned } = await setup();
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const originalReadWorker = (
    await vi.importActual<typeof import("../../src/release/binding-sources.ts")>(
      "../../src/release/binding-sources.ts",
    )
  ).readWorker;
  let mismatch: unknown;
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(0) ^ 1, 0);
  const outcome = await run((target) =>
    withStageDirectory(target, async (stage) => {
      overrideOpen.mockImplementation(async (...args: Parameters<typeof actual.open>) => {
        const file = await actual.open(...args);
        if (args[0] === worker && args[1] === "r") {
          const read = file.read.bind(file);
          file.read = (async (buffer: Buffer, offset: number, length: number, position: number) => {
            const result = await read(buffer, offset, length, position);
            if (position === 0 && result.bytesRead > 0)
              buffer.writeUInt8(changed.readUInt8(0), offset);
            return result;
          }) as typeof file.read;
        }
        return file;
      });
      vi.mocked(readWorker).mockImplementationOnce(async (...args) => {
        try {
          return await originalReadWorker(...args);
        } catch (error) {
          mismatch = error;
          throw error;
        }
      });
      return stageLooseWorker(target, stage);
    }),
  );
  expect(mismatch).toBeInstanceOf(InputMismatch);
  expect("cause" in outcome && outcome.cause).toBe(mismatch);
  expect(outcome).toMatchObject({
    reason: "input-changed",
    operation: "read locked worker",
    path: worker,
    expected: hash(bytes),
    observed: hash(changed),
  });
  await cleaned();
});

test.each(["create", "write", "close", "stat"] as const)(
  "retains the cause of a staged file %s fault",
  async (fault) => {
    const { run, cleaned, worker } = await setup();
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const cause = Object.assign(new Error(fault), {
      code: fault === "create" ? "EEXIST" : "EIO",
    });
    let stagedPath = "";
    let verifierClosed = false;
    const sourceClosed = vi.fn();
    const lateRecheck = vi.fn(() => {
      throw new Error("late directory check");
    });
    const outcome = await run((target) =>
      withStageDirectory(target, async (stage) => {
        stagedPath = join(stage.path, name);
        overrideOpen.mockImplementation(async (...args: Parameters<typeof actual.open>) => {
          if (args[0] === worker && args[1] === "r") {
            const source = await actual.open(...args);
            const close = source.close.bind(source);
            vi.spyOn(source, "close").mockImplementationOnce(async () => {
              await close();
              sourceClosed(verifierClosed);
            });
            return source;
          }
          if (args[0] !== stagedPath) return actual.open(...args);
          if (fault === "create" && args[1] === "wx") throw cause;
          const file = await actual.open(...args);
          if (fault === "write" && args[1] === "wx")
            vi.spyOn(file, "writeFile").mockRejectedValueOnce(cause);
          if (fault === "stat" && args[1] === "wx") {
            const stat = file.stat.bind(file);
            vi.spyOn(file, "stat").mockImplementationOnce(stat).mockRejectedValueOnce(cause);
          }
          if (fault === "close" && args[1] === "r") {
            const close = file.close.bind(file);
            vi.spyOn(file, "close").mockImplementationOnce(async () => {
              await close();
              verifierClosed = true;
              throw cause;
            });
          }
          return file;
        });
        return stageLooseWorker(target, {
          ...stage,
          async verifyDirectory() {
            if (verifierClosed) lateRecheck();
            await stage.verifyDirectory();
          },
        });
      }),
    );
    const operation = {
      create: "create stage file",
      write: "write stage file",
      close: "close stage verifier",
      stat: "stat stage file",
    }[fault];
    expect(outcome).toMatchObject({ reason: "stage-failed", operation, path: stagedPath });
    expect("cause" in outcome && outcome.cause).toBe(cause);
    expect(outcome).not.toHaveProperty("closeFailures");
    expect(sourceClosed).toHaveBeenCalledExactlyOnceWith(fault === "close");
    expect(lateRecheck).not.toHaveBeenCalled();
    await cleaned();
  },
);
