import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  bindingOperation,
  bindingSide,
  macMember,
  macRolePaths,
  macUnpackedPrefix,
  pristineRole,
  type releaseGuard,
} from "@geomodforge/contracts";
import { afterEach, expect, test, vi } from "vitest";
import { buildStage } from "../../src/staging/build-stage.js";
import { decodeImage } from "../../src/staging/image.js";

const failWrite = vi.hoisted(() => ({ path: "" }));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const file = await fs.open(...args);
      if (args[0] === failWrite.path && args[1] === "wx") {
        const write = file.write.bind(file);
        Object.defineProperty(file, "write", {
          value: async (bytes: Buffer, offset: number) => {
            await write(bytes, offset, 3);
            throw new Error("ASAR output write failed.");
          },
        });
        file[Symbol.asyncDispose] = async () => {
          await file.close();
          throw new Error("ASAR output close failed.");
        };
      }
      return file;
    },
  };
});

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const blockSize = 16;

function integrity(bytes: Buffer) {
  const blocks = Array.from({ length: Math.ceil(bytes.length / blockSize) }, (_, index) =>
    hash(bytes.subarray(index * blockSize, (index + 1) * blockSize)),
  );
  return { algorithm: "SHA256", hash: hash(bytes), blockSize, blocks };
}

type entry = {
  size?: number;
  offset?: string;
  unpacked?: boolean;
  integrity?: ReturnType<typeof integrity>;
  files?: Record<string, entry>;
};

function payload(guards: readonly releaseGuard[]) {
  const original = Buffer.alloc(Math.max(0, ...guards.map(({ endByte }) => endByte)) + 8, 95);
  const deletions = new Set<number>();
  const inserts = new Map<number, Buffer[]>();
  for (const guard of guards) {
    Buffer.from(guard.expectedBytes, "base64").copy(original, guard.startByte);
    if (guard.operation === bindingOperation.verify) continue;
    if (guard.operation === bindingOperation.replace) {
      for (let i = guard.startByte; i < guard.endByte; i++) deletions.add(i);
    }
    const offset =
      guard.operation === bindingOperation.insert && guard.side === bindingSide.after
        ? guard.endByte
        : guard.startByte;
    const atOffset = inserts.get(offset) ?? [];
    atOffset.push(Buffer.from(guard.replacementBytes, "base64"));
    inserts.set(offset, atOffset);
  }
  const expected = Buffer.concat(
    Array.from(original, (_byte, i) => [
      ...(inserts.get(i) ?? []),
      ...(!deletions.has(i) ? [original.subarray(i, i + 1)] : []),
    ]).flat(),
  );
  return { original, expected };
}

let root: string | undefined;
afterEach(async () => {
  failWrite.path = "";
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

async function fixture(name: string) {
  root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-stage-"));
  const bundle = join(root, "Geoplanetical.app");
  const directory = join(root, "stage");
  await mkdir(directory);
  const image = decodeImage(
    JSON.parse(await readFile(new URL(`fixtures/image-${name}.txt`, import.meta.url), "utf8")),
  );
  const asarRole = image.roles.find(({ role }) => role === pristineRole.asar);
  const workerRole = image.roles.find(({ role }) => role === pristineRole.worker);
  if (!asarRole || !("members" in asarRole) || !workerRole || !("guards" in workerRole))
    throw new Error("Incomplete fixture.");
  const worker = payload(workerRole.guards);
  const header: entry = { files: {} };
  function add(member: string, value: entry) {
    const parts = member.split("/");
    const name = parts.pop();
    if (!name) throw new Error("Missing member name.");
    let cursor = header;
    for (const part of parts) {
      cursor.files ??= {};
      cursor.files[part] ??= { files: {} };
      cursor = cursor.files[part];
    }
    cursor.files ??= {};
    cursor.files[name] = value;
  }
  const members = asarRole.members.map(({ member, guards }) => ({ member, ...payload(guards) }));
  let offset = 0;
  for (const { member, original } of members) {
    add(member, { offset: String(offset), size: original.length, integrity: integrity(original) });
    offset += original.length;
  }
  add(macMember.worker, {
    unpacked: true,
    size: worker.original.length,
    integrity: integrity(worker.original),
  });
  const writeMember = async (name: string, bytes: Buffer) => {
    const path = join(bundle, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    return path;
  };
  const helpers = await Promise.all(
    image.helpers.map(async (helper) => {
      const bytes = Buffer.from("abc");
      const path = await writeMember(helper.path, bytes);
      add(helper.path.slice(macUnpackedPrefix.length), {
        unpacked: true,
        size: bytes.length,
        integrity: integrity(bytes),
      });
      return { ...helper, path, fingerprint: { sizeBytes: bytes.length, sha256: hash(bytes) } };
    }),
  );
  const json = Buffer.from(JSON.stringify(header));
  const padded = Math.ceil(json.length / 4) * 4;
  const frame = Buffer.alloc(16 + padded);
  for (const [index, value] of [4, padded + 8, padded + 4, json.length].entries())
    frame.writeUInt32LE(value, index * 4);
  json.copy(frame, 16);
  const archive = Buffer.concat([frame, ...members.map(({ original }) => original)]);
  const asar = await writeMember(macRolePaths.asar, archive);
  const workerPath = await writeMember(macRolePaths.worker, worker.original);
  const selected = {
    asar: { ...(await stat(asar, { bigint: true })), path: asar },
    worker: { ...(await stat(workerPath, { bigint: true })), path: workerPath },
  };
  const input = {
    ...image,
    helpers: image.helpers.map((helper, index) => ({
      ...helper,
      fingerprint: helpers[index]?.fingerprint ?? helper.fingerprint,
    })),
    roles: image.roles.map((role) =>
      role.role === pristineRole.asar ? { ...role, headerSha256: hash(json) } : role,
    ),
    identity: {
      ...image.identity,
      bindings: {
        ...image.identity.bindings,
        build: {
          ...image.identity.bindings.build,
          pristine: {
            ...image.identity.bindings.build.pristine,
            asar: { sizeBytes: archive.length, sha256: hash(archive) },
            worker: { sizeBytes: worker.original.length, sha256: hash(worker.original) },
          },
        },
      },
    },
  };
  return { bundle, directory, input, selected, members, worker, offset, helpers };
}

test.each(["disabled", "enabled"])(
  "stages %s image bytes, offsets and block integrity",
  async (name) => {
    const f = await fixture(name);
    const stage = await buildStage(f.input, f.bundle, f.directory, f.selected, (path) =>
      readFile(path),
    );
    const archive = await readFile(stage.asar.path);
    const start = archive.readUInt32LE(4) + 8;
    const json = archive.subarray(16, 16 + archive.readUInt32LE(12));
    const header: entry = JSON.parse(json.toString());
    const find = (member: string) =>
      member
        .split("/")
        .reduce<entry | undefined>((entry, segment) => entry?.files?.[segment], header);
    expect(stage.header).toBe(hash(json));
    expect(stage.asar.sha256).toBe(hash(archive));
    const actualWorker = await readFile(stage.worker.path);
    expect(actualWorker).toEqual(f.worker.expected);
    expect(find(macMember.worker)).toEqual({
      unpacked: true,
      size: actualWorker.length,
      integrity: integrity(actualWorker),
    });
    let originalOffset = 0;
    let appendedOffset = f.offset;
    for (const { member, original, expected } of f.members) {
      const changed = !original.equals(expected);
      const offset = changed ? appendedOffset : originalOffset;
      expect(find(member)).toEqual({
        offset: String(offset),
        size: expected.length,
        integrity: integrity(expected),
      });
      expect(archive.subarray(start + offset, start + offset + expected.length)).toEqual(expected);
      originalOffset += original.length;
      if (changed) appendedOffset += expected.length;
    }
    expect(archive.length).toBe(start + appendedOffset);
  },
);

test("rejects a corrupt helper before staging output", async () => {
  const f = await fixture("enabled");
  const helper = f.helpers[0];
  if (!helper) throw new Error("Missing helper.");
  await writeFile(helper.path, "bad");
  await expect(
    buildStage(f.input, f.bundle, f.directory, f.selected, (path) => readFile(path)),
  ).rejects.toThrow(/Helper hash/);
});

test("rejects a selected worker that has been replaced", async () => {
  const f = await fixture("disabled");
  await rm(f.selected.worker.path);
  await writeFile(f.selected.worker.path, f.worker.original);
  await expect(
    buildStage(f.input, f.bundle, f.directory, f.selected, (path) => readFile(path)),
  ).rejects.toThrow(/Input changed after verification/);
});

test("rejects an independently inconsistent original header", async () => {
  const f = await fixture("disabled");
  const image = {
    ...f.input,
    roles: f.input.roles.map((role) =>
      "members" in role ? { ...role, headerSha256: "0".repeat(64) } : role,
    ),
  };
  await expect(
    buildStage(image, f.bundle, f.directory, f.selected, (path) => readFile(path)),
  ).rejects.toThrow(/Original archive header/);
});

test("rejects guard drift even when the archive and worker fingerprints match", async () => {
  const f = await fixture("disabled");
  const image = {
    ...f.input,
    roles: f.input.roles.map((role) =>
      "guards" in role
        ? {
            ...role,
            guards: role.guards.map((guard, index) =>
              index === 0
                ? { ...guard, expectedBytes: Buffer.from("drift").toString("base64") }
                : guard,
            ),
          }
        : role,
    ),
  };
  await expect(
    buildStage(image, f.bundle, f.directory, f.selected, (path) => readFile(path)),
  ).rejects.toThrow(/guard bytes/);
});

test("preserves a real partial output and secondary close failure for transaction cleanup", async () => {
  const f = await fixture("disabled");
  const before = await readFile(f.selected.asar.path);
  const output = join(f.directory, "app.asar");
  failWrite.path = output;
  const stage = () =>
    buildStage(f.input, f.bundle, f.directory, f.selected, (path) => readFile(path));
  await expect(stage()).rejects.toMatchObject({
    path: output,
    role: "asar",
    cause: {
      suppressed: { message: "ASAR output write failed." },
      error: { message: "ASAR output close failed." },
    },
  });
  expect(await readFile(output)).toHaveLength(3);
  expect(await readFile(f.selected.asar.path)).toEqual(before);
  await rm(f.directory, { recursive: true });
  await mkdir(f.directory);
  failWrite.path = "";
  expect((await stage()).asar.path).toBe(output);
});
