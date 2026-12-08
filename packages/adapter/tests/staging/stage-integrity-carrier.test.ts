import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRawHeader } from "@electron/asar";
import { afterEach, expect, test, vi } from "vitest";
import { stageIntegrityCarrier } from "../../src/staging/stage-integrity-carrier.ts";
import { stagePackedArchive } from "../../src/staging/stage-packed-archive.ts";
import {
  withInstallTarget,
  withStageDirectory,
} from "../../src/transaction/install-transaction.ts";
import { locate } from "../integrity/fixtures/inspect-integrity.ts";
import { checkedFixture, fixture } from "../release/fixtures/preflight-image.ts";

const overrideOpen = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: (...args: Parameters<typeof fs.open>) => overrideOpen(...args) ?? fs.open(...args),
  };
});

const roots: string[] = [];
const name = "integrity-carrier.exe";
const digest = "1".repeat(64);
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

afterEach(async () => {
  overrideOpen.mockReset();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function verifyPair(bytes: Buffer, archive: string) {
  const { json, offset } = locate(bytes);
  const expected = hash(getRawHeader(archive).headerString);
  expect(JSON.parse(json)).toEqual([
    { file: "resources\\app.asar", alg: "SHA256", value: expected },
  ]);
  expect(bytes.toString("ascii", offset, offset + 64)).toBe(expected);
  return expected;
}

async function setup(
  edit?: (bytes: Buffer) => Buffer | undefined,
  portable = process.platform !== "win32",
) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-carrier-"));
  roots.push(root);
  const { paths, profile } = await fixture({
    gameRoot: join(root, "game"),
    manifestPath: join(root, "manifest.acf"),
  });
  const exe = join(paths.gameRoot, profile.executable.path);
  const original = await readFile(exe);
  const bytes = edit?.(original) ?? original;
  if (edit) {
    await writeFile(exe, bytes);
    profile.executable.sha256 = hash(bytes);
    profile.executable.sizeBytes = bytes.length;
  }
  const lockDirectory = join(root, "locks");
  const inputs = [
    exe,
    join(paths.gameRoot, profile.asar.path),
    join(paths.gameRoot, profile.looseWorker.path),
  ];
  const hashes = () => Promise.all(inputs.map(async (path) => hash(await readFile(path))));
  const before = await hashes();
  const run = async <T>(use: Parameters<typeof withInstallTarget<T>>[1]) =>
    portable
      ? use(await checkedFixture(paths, profile), async () => undefined)
      : withInstallTarget(paths, use, {
          profile,
          lockDirectory,
          gameState: async () => undefined,
          freeBytes: async () => 100_000_000n,
        });
  const staged = () =>
    run((target) =>
      withStageDirectory(target, (stage) => stageIntegrityCarrier(target, stage, digest)),
    );
  async function cleaned(replacement = bytes, collision = false) {
    expect(await hashes()).toEqual([hash(replacement), ...before.slice(1)]);
    if (!collision) {
      expect(
        (await readdir(paths.gameRoot)).filter((entry) => entry.startsWith(".geomodforge-stage-")),
      ).toEqual([]);
    }
    if (portable) await expect(readdir(lockDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    else
      expect(
        await readdir(lockDirectory).catch((error) => {
          if (error.code === "ENOENT") return [];
          throw error;
        }),
      ).toEqual([]);
  }
  return { root, exe, bytes, run, staged, cleaned };
}

test("independently verifies the staged pair and preserves all bytes outside the digest", async () => {
  const { run, bytes, cleaned } = await setup((bytes) => {
    const { offset } = locate(bytes);
    bytes.copy(bytes, 384, offset, offset + 64);
  }, true);
  expect(
    await run((target) =>
      withStageDirectory(target, async (stage) => {
        const archive = await stagePackedArchive(target, stage);
        if ("status" in archive) throw new Error(JSON.stringify(archive));
        const carrier = await stageIntegrityCarrier(target, stage, archive.headerJsonSha256);
        if ("status" in carrier) throw new Error(JSON.stringify(carrier));
        const actual = await readFile(carrier.path);
        const expected = verifyPair(actual, archive.path);
        const { offset, length, payload } = locate(bytes);
        expect(locate(actual)).toMatchObject({ offset, length, payload });
        expect(actual.subarray(0, offset).equals(bytes.subarray(0, offset))).toBe(true);
        expect(actual.subarray(offset + 64).equals(bytes.subarray(offset + 64))).toBe(true);
        expect(carrier).toMatchObject({
          path: join(stage.path, name),
          sizeBytes: bytes.length,
          sha256: hash(actual),
          headerJsonSha256: expected,
        });
        expect(() => verifyPair(bytes, archive.path)).toThrow();
        return true;
      }),
    ),
  ).toBe(true);
  await cleaned();
});

test.each([
  "missing",
  "duplicate type",
  "duplicate name",
  "duplicate language",
  "malformed",
  "wrong digest",
  "raw encoding",
] as const)("rejects %s before creating a stage file", async (kind) => {
  const edit = (bytes: Buffer) => {
    const { root, type, language, leaf, offset, payload, length } = locate(bytes);
    if (kind === "missing") bytes.writeUInt16LE(0, root + 12);
    if (kind === "duplicate type") {
      bytes.writeUInt16LE(2, root + 12);
      bytes.copy(bytes, root + 24, root + 16, root + 24);
    }
    if (kind === "duplicate name") bytes.writeUInt16LE(2, type + 12);
    if (kind === "duplicate language") bytes.writeUInt16LE(2, language + 14);
    if (kind === "malformed") bytes[payload] = 0;
    if (kind === "wrong digest") bytes.write(digest, offset);
    if (kind === "raw encoding") {
      bytes[payload + length] = 32;
      bytes.writeUInt32LE(length + 1, leaf + 4);
    }
    return bytes;
  };
  if (kind !== "raw encoding" && process.platform === "win32") {
    const { run, cleaned } = await setup(edit, false);
    const use = vi.fn(async () => undefined);
    expect(await run(use)).toMatchObject({ status: "refused" });
    expect(use).not.toHaveBeenCalled();
    await cleaned();
  }

  const { run, cleaned, bytes } = await setup(
    kind === "raw encoding" ? edit : undefined,
    kind !== "raw encoding" || process.platform !== "win32",
  );
  const mutated = Buffer.from(bytes);
  if (kind !== "raw encoding") edit(mutated);
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const stageOpen = vi.fn();
  const result = await run((target) =>
    withStageDirectory(target, (stage) => {
      overrideOpen.mockImplementation((path, flags) => {
        if (flags === "wx" && String(path).endsWith(name)) stageOpen();
        if (kind === "raw encoding" || path !== target.executable || flags !== "r") return;
        return actual.open(path, flags).then((handle) => {
          const read = handle.read.bind(handle);
          vi.spyOn(handle, "read").mockImplementation((async (
            buffer: Buffer,
            offset: number,
            length: number,
            position: number,
          ) => {
            const result = await read(buffer, offset, length, position);
            mutated.copy(buffer, offset, position, position + result.bytesRead);
            return result;
          }) as typeof handle.read);
          return handle;
        });
      });
      return stageIntegrityCarrier(target, stage, digest);
    }),
  );
  expect(result).toMatchObject({
    status: "refused",
    operation: "read locked executable",
    cause: {
      message: expect.stringMatching(
        {
          missing: /PE resource cardinality/,
          "duplicate type": /PE resource cardinality/,
          "duplicate name": /PE resource cardinality/,
          "duplicate language": /PE resource cardinality/,
          malformed: /JSON/,
          "wrong digest": /archive integrity digest/,
          "raw encoding": /Unexpected raw archive integrity encoding/,
        }[kind],
      ),
    },
  });
  expect(stageOpen).not.toHaveBeenCalled();
  await cleaned();
});

test("rejects a malformed incoming digest", async () => {
  const { run, cleaned } = await setup();
  expect(
    await run((target) =>
      withStageDirectory(target, (stage) => stageIntegrityCarrier(target, stage, `${digest}\n`)),
    ),
  ).toMatchObject({ reason: "stage-failed", operation: "validate staged header digest" });
  await cleaned();
});

test.each(["inside", "outside"])("rejects readback tampering %s the digest", async (kind) => {
  const { staged, cleaned, bytes } = await setup();
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  overrideOpen.mockImplementation((path, flags) => {
    if (flags !== "r" || !String(path).endsWith(name)) return;
    return (async () => {
      const handle = await actual.open(path, "r");
      const read = handle.read.bind(handle);
      vi.spyOn(
        handle as {
          read: (
            buffer: Buffer,
            offset: number,
            length: number,
            position: number,
          ) => Promise<{ bytesRead: number; buffer: Buffer }>;
        },
        "read",
      ).mockImplementation(async (buffer, offset, length, position) => {
        const result = await read(buffer, offset, length, position);
        const index = kind === "inside" ? locate(bytes).offset : 384;
        if (
          typeof position === "number" &&
          typeof offset === "number" &&
          position <= index &&
          index < position + result.bytesRead
        ) {
          const byte = offset + index - position;
          buffer.writeUInt8(buffer.readUInt8(byte) ^ 1, byte);
        }
        return result;
      });
      return handle;
    })();
  });
  expect(await staged()).toMatchObject({
    reason: "stage-failed",
    operation: "verify stage file",
    cause: expect.any(Error),
  });
  await cleaned();
});

test.each(["before staging", "before final recheck"])(
  "preserves a source replacement %s",
  async (when) => {
    const { root, exe, run, cleaned } = await setup();
    const replacement = Buffer.from("replacement");
    async function replace() {
      await rename(exe, join(root, "original.exe"));
      await writeFile(exe, replacement);
    }
    expect(
      await run((target) =>
        withStageDirectory(target, async (stage) => {
          if (when === "before staging") await replace();
          let calls = 0;
          return stageIntegrityCarrier(
            target,
            {
              ...stage,
              async verifyDirectory() {
                await stage.verifyDirectory();
                if (++calls === 2) await replace();
              },
            },
            digest,
          );
        }),
      ),
    ).toMatchObject({ reason: "input-changed", path: exe });
    await cleaned(replacement);
  },
);

test.each([
  ["open", "EMFILE", "open locked executable"],
  ["stat", "EIO", "inspect locked executable"],
  ["read", "EIO", "read locked executable"],
] as const)("reports source %s failure against the executable", async (action, code, operation) => {
  const { run, exe, cleaned } = await setup((bytes) =>
    Buffer.concat([bytes, Buffer.alloc(4 * 1024 * 1024)]),
  );
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const error = Object.assign(new Error(code), { code });
  const result = await run((target) =>
    withStageDirectory(target, (stage) => {
      overrideOpen.mockImplementation((path, flags) => {
        if (path !== target.executable || flags !== "r") return;
        if (action === "open") return Promise.reject(error);
        return actual.open(path, flags).then((handle) => {
          if (action === "stat") {
            vi.spyOn(handle, "stat").mockRejectedValueOnce(error);
          } else {
            const read = handle.read.bind(handle);
            vi.spyOn(
              handle as {
                read: (
                  buffer: Buffer,
                  offset: number,
                  length: number,
                  position: number,
                ) => Promise<{ bytesRead: number; buffer: Buffer }>;
              },
              "read",
            ).mockImplementation((buffer, offset, length, position) => {
              if (position === 1024 * 1024) return Promise.reject(error);
              return read(buffer, offset, length, position);
            });
          }
          return handle;
        });
      });
      return stageIntegrityCarrier(target, stage, digest);
    }),
  );
  expect(result).toMatchObject({ reason: "stage-failed", path: exe, operation, detail: code });
  expect("cause" in result && result.cause).toBe(error);
  await cleaned();
});

test("cleans up a partial write and succeeds on retry", async () => {
  const { staged, cleaned } = await setup((bytes) =>
    Buffer.concat([bytes, Buffer.alloc(4 * 1024 * 1024)]),
  );
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const writeCause = new Error("ENOSPC");
  let stagedPath: string | undefined;
  overrideOpen.mockImplementation((path, flags) => {
    if (flags !== "wx" || !String(path).endsWith(name)) return;
    stagedPath = path;
    return actual.open(path, flags).then((handle) => {
      const write = handle.write.bind(handle);
      vi.spyOn(handle, "write").mockImplementationOnce(async () => {
        await write(Buffer.from("partial"), 0, 7, 0);
        throw writeCause;
      });
      return handle;
    });
  });
  const failure = await staged();
  expect("cause" in failure && failure.cause).toBe(writeCause);
  expect(stagedPath).toEqual(expect.any(String));
  expect(failure).toMatchObject({
    reason: "stage-failed",
    operation: "write stage file",
    path: stagedPath,
    detail: "ENOSPC",
  });
  await cleaned();
  overrideOpen.mockReset();
  expect(await staged()).toMatchObject({ headerJsonSha256: digest });
  await cleaned();
});

test("preserves an exclusive-create collision and releases the lock", async () => {
  const { run, cleaned } = await setup();
  let collision = "";
  expect(
    await run((target) =>
      withStageDirectory(target, async (stage) => {
        collision = join(stage.path, name);
        await writeFile(collision, "keep");
        return stageIntegrityCarrier(target, stage, digest);
      }),
    ),
  ).toMatchObject({
    reason: "stage-cleanup-failed",
    outcome: { reason: "stage-failed", operation: "create stage file", path: collision },
  });
  expect(await readFile(collision, "utf8")).toBe("keep");
  await cleaned(undefined, true);
});

test.each(["sync", "close", "stat"] as const)(
  "retains the cause of a staged file %s fault",
  async (fault) => {
    const { run, cleaned, exe } = await setup();
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const cause = Object.assign(new Error(fault), {
      code: "EIO",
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
          if (args[0] === exe && args[1] === "r") {
            const source = await actual.open(...args);
            const close = source.close.bind(source);
            vi.spyOn(source, "close").mockImplementationOnce(async () => {
              await close();
              sourceClosed(verifierClosed);
            });
            return source;
          }
          if (args[0] !== stagedPath) return actual.open(...args);
          const file = await actual.open(...args);
          if (fault === "sync" && args[1] === "wx")
            vi.spyOn(file, "sync").mockRejectedValueOnce(cause);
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
        return stageIntegrityCarrier(
          target,
          {
            ...stage,
            async verifyDirectory() {
              if (verifierClosed) lateRecheck();
              await stage.verifyDirectory();
            },
          },
          digest,
        );
      }),
    );
    const operation = {
      sync: "sync stage file",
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

test("classifies an original digest mismatch after successful preflight", async () => {
  const { run, exe, cleaned } = await setup();
  const outcome = await run((target) =>
    withStageDirectory(target, (stage) => {
      const profile = {
        ...target.profile,
        archiveIntegrity: { ...target.profile.archiveIntegrity, value: digest },
      };
      return stageIntegrityCarrier({ ...target, profile }, stage, digest);
    }),
  );
  expect(outcome).toMatchObject({
    reason: "input-changed",
    path: exe,
    operation: "read locked executable",
    cause: expect.any(Error),
  });
  await cleaned();
});
