import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRawHeader } from "@electron/asar";
import { afterEach, expect, test, vi } from "vitest";
import { withInstallTarget, withStageDirectory } from "../src/install-transaction.ts";
import { stageIntegrityCarrier } from "../src/stage-integrity-carrier.ts";
import { stagePackedArchive } from "../src/stage-packed-archive.ts";
import { fixture } from "./fixtures/preflight-image.ts";

const overrideOpen = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: (...args: Parameters<typeof fs.open>) => overrideOpen(...args) ?? fs.open(...args),
  };
});

const windows = test.runIf(process.platform === "win32");
const roots: string[] = [];
const name = "integrity-carrier.exe";
const digest = "1".repeat(64);
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

afterEach(async () => {
  overrideOpen.mockReset();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function locate(bytes: Buffer) {
  const coff = bytes.readUInt32LE(0x3c) + 4;
  const optional = coff + 20;
  const sections = optional + bytes.readUInt16LE(coff + 16);
  function fileOffset(rva: number) {
    for (let index = 0; index < bytes.readUInt16LE(coff + 2); index++) {
      const section = sections + index * 40;
      const delta = rva - bytes.readUInt32LE(section + 12);
      if (delta >= 0 && delta < bytes.readUInt32LE(section + 16)) {
        return bytes.readUInt32LE(section + 20) + delta;
      }
    }
    throw new Error("Unmapped RVA");
  }
  const root = fileOffset(bytes.readUInt32LE(optional + 112 + 2 * 8));
  function entry(directory: number, key: string | number) {
    const count = bytes.readUInt16LE(directory + 12) + bytes.readUInt16LE(directory + 14);
    for (let index = 0; index < count; index++) {
      const slot = directory + 16 + index * 8;
      const id = bytes.readUInt32LE(slot);
      const address = root + (id & 0x7fffffff);
      const label =
        id < 0x80000000
          ? id
          : bytes.toString("utf16le", address + 2, address + 2 + bytes.readUInt16LE(address) * 2);
      if (label === key) return root + (bytes.readUInt32LE(slot + 4) & 0x7fffffff);
    }
    throw new Error(`Missing resource ${key}`);
  }
  const type = entry(root, "INTEGRITY");
  const language = entry(type, "ELECTRONASAR");
  const leaf = entry(language, 1033);
  const payload = fileOffset(bytes.readUInt32LE(leaf));
  const length = bytes.readUInt32LE(leaf + 4);
  const json = bytes.toString("utf8", payload, payload + length);
  const offset = payload + json.indexOf('"value":"') + '"value":"'.length;
  return { root, type, language, leaf, payload, length, json, offset };
}

function verifyPair(bytes: Buffer, archive: string) {
  const { json, offset } = locate(bytes);
  const expected = hash(getRawHeader(archive).headerString);
  expect(JSON.parse(json)).toEqual([
    { file: "resources\\app.asar", alg: "SHA256", value: expected },
  ]);
  expect(bytes.toString("ascii", offset, offset + 64)).toBe(expected);
  return expected;
}

async function setup(edit?: (bytes: Buffer) => Buffer | undefined) {
  const root = await mkdtemp(join(tmpdir(), "geomodkit-carrier-"));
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
  const run = <T>(use: Parameters<typeof withInstallTarget<T>>[1]) =>
    withInstallTarget(paths, use, {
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
        (await readdir(paths.gameRoot)).filter((entry) => entry.startsWith(".geomodkit-stage-")),
      ).toEqual([]);
    }
    expect(
      await readdir(lockDirectory).catch((error) => {
        if (error.code === "ENOENT") return [];
        throw error;
      }),
    ).toEqual([]);
  }
  return { root, exe, bytes, run, staged, cleaned };
}

windows(
  "independently verifies the staged pair and preserves all bytes outside the digest",
  async () => {
    const { run, bytes, cleaned } = await setup((bytes) => {
      const { offset } = locate(bytes);
      bytes.copy(bytes, 384, offset, offset + 64);
    });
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
          expect(carrier).toEqual({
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
  },
);

windows.each([
  "missing",
  "duplicate type",
  "duplicate name",
  "duplicate language",
  "malformed",
  "wrong digest",
  "raw encoding",
])("rejects %s before creating a stage file", async (kind) => {
  const { staged, cleaned } = await setup((bytes) => {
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
  });
  overrideOpen.mockImplementation((_path, flags) => {
    if (flags === "wx" && String(_path).endsWith(name))
      throw new Error("unexpected carrier creation");
  });
  const result = await staged();
  expect(result).toMatchObject({ status: "refused" });
  expect(JSON.stringify(result)).not.toContain("unexpected carrier creation");
  await cleaned();
});

windows("rejects a malformed incoming digest", async () => {
  const { run, cleaned } = await setup();
  expect(
    await run((target) =>
      withStageDirectory(target, (stage) => stageIntegrityCarrier(target, stage, `${digest}\n`)),
    ),
  ).toMatchObject({ reason: "stage-failed", operation: "validate staged header digest" });
  await cleaned();
});

windows.each(["inside", "outside"])("rejects readback tampering %s the digest", async (kind) => {
  const { staged, cleaned, bytes } = await setup();
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  overrideOpen.mockImplementation((path, flags) => {
    if (flags !== "r" || !String(path).endsWith(name)) return;
    return (async () => {
      const handle = await actual.open(path, "r");
      const read = handle.read.bind(handle);
      vi.spyOn(handle, "read").mockImplementation(async (buffer, offset, length, position) => {
        const result = await read(buffer, offset, length, position);
        const index = kind === "inside" ? locate(bytes).offset : 384;
        if (
          typeof position === "number" &&
          typeof offset === "number" &&
          position <= index &&
          index < position + result.bytesRead
        ) {
          (buffer as Buffer)[offset + index - position] ^= 1;
        }
        return result;
      });
      return handle;
    })();
  });
  expect(await staged()).toMatchObject({ reason: "stage-failed", operation: "verify stage file" });
  await cleaned();
});

windows.each(["before staging", "before final recheck"])(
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

windows.each([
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
            vi.spyOn(handle, "read").mockImplementation((buffer, offset, length, position) => {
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
  await cleaned();
});

windows("cleans up a partial write and succeeds on retry", async () => {
  const { staged, cleaned } = await setup((bytes) =>
    Buffer.concat([bytes, Buffer.alloc(4 * 1024 * 1024)]),
  );
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  let stagedPath: string | undefined;
  overrideOpen.mockImplementation((path, flags) => {
    if (flags !== "wx" || !String(path).endsWith(name)) return;
    stagedPath = path;
    return actual.open(path, flags).then((handle) => {
      const write = handle.write.bind(handle);
      vi.spyOn(handle, "write").mockImplementationOnce(async () => {
        await write(Buffer.from("partial"), 0, 7, 0);
        throw new Error("ENOSPC");
      });
      return handle;
    });
  });
  const failure = await staged();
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

windows("preserves an exclusive-create collision and releases the lock", async () => {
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
