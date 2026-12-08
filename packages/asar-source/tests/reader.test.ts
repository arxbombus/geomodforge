import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import {
  createPackageWithOptions,
  extractFile,
  getRawHeader,
  listPackage,
  statFile,
} from "@electron/asar";
import { expect, test } from "vitest";
import { AsarMemberError, readAsar, readRange } from "../src/index.ts";
import { frame, memory } from "./miniature.ts";

test("miniature v1 agrees with the pinned ASAR oracle", async () => {
  const root = await mkdtemp(join(tmpdir(), "asar-source-test-"));
  try {
    const input = join(root, "input");
    const archive = join(root, "miniature.asar");
    await mkdir(join(input, "nested"), { recursive: true });
    await writeFile(join(input, "nested", "note.txt"), "packed text");
    await writeFile(join(input, "binary"), Buffer.from([0, 255, 128, 13]));
    await writeFile(join(input, "empty"), "");
    await writeFile(join(input, "loose.bin"), "loose");
    await symlink("binary", join(input, "alias"));
    await symlink("binary", join(input, "loose-alias"));
    await createPackageWithOptions(input, archive, { unpack: "{loose.bin,loose-alias}" });
    expect(statFile(archive, "alias", false)).toEqual({ link: "binary" });
    expect(statFile(archive, "loose-alias", false)).toEqual({ link: "binary", unpacked: true });

    const file = await open(archive, "r");
    try {
      const reader = await readAsar(file, (await stat(archive)).size);
      const inventory = listPackage(archive, { isPack: false }).flatMap((name) => {
        const path = name.split(sep).join("/").replace(/^\//, "");
        const info = statFile(archive, path, false);
        if ("files" in info) return [];
        const kind = "link" in info ? "link" : info.unpacked ? "unpacked" : "packed";
        return [{ path, kind }];
      });
      const byPath = (left: { path: string }, right: { path: string }) =>
        left.path.localeCompare(right.path);
      expect(reader.members().sort(byPath)).toEqual(inventory.sort(byPath));
      for (const { path, kind } of inventory) {
        if (kind === "packed") {
          const expected = extractFile(archive, path, false);
          expect(await reader.readPacked(path, expected.length)).toEqual(expected);
        } else {
          await expect(reader.readPacked(path, 100)).rejects.toThrow("invalid packed");
        }
      }
      expect(reader.headerDigest).toBe(
        createHash("sha256").update(getRawHeader(archive).headerString).digest("hex"),
      );
      await expect(readAsar(file, 16)).rejects.toThrow("invalid ASAR header lengths");
      expect(await readRange(file, 0, 4)).toEqual(Buffer.from([4, 0, 0, 0]));
    } finally {
      await file.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
    await expect(stat(root)).rejects.toMatchObject({ code: "ENOENT" });
  }
});

test.each([
  { files: [] },
  ...["", ".", "..", "a/b", "a\\b", "a\0b"].map((name) => ({ files: { [name]: {} } })),
  ...[
    null,
    [],
    { files: {}, link: "x" },
    { link: 1 },
    { link: "x", unpacked: "true" },
    { link: "x", unpacked: true, offset: "0" },
    { link: "x", size: 0 },
    { size: 0, unpacked: true, offset: "0" },
    { size: -1, offset: "0" },
    { size: 1, offset: "-1" },
    { size: 1, offset: "9007199254740992" },
    { size: 2, offset: "0" },
    { size: 0, offset: "2" },
    { size: 9007199254740992, offset: "0" },
  ].map((bad) => ({ files: { good: { size: 1, offset: "0" }, bad } })),
])("rejects malformed headers before payload access (%j)", async (header) => {
  const framed = frame(Buffer.from(JSON.stringify(header)));
  const { file, positions } = memory(Buffer.concat([framed, Buffer.from("x")]));
  await expect(readAsar(file, framed.length + 1)).rejects.toThrow(/ASAR/);
  expect(positions).toEqual([0, 16]);
});

test("names the malformed member and carries the header digest", async () => {
  const json = Buffer.from(
    JSON.stringify({ files: { dir: { files: { bad: { size: 2, offset: "0" } } } } }),
  );
  const framed = frame(json);
  const { file } = memory(Buffer.concat([framed, Buffer.from("x")]));
  const error = await readAsar(file, framed.length + 1).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(AsarMemberError);
  expect(error).toMatchObject({
    member: "dir/bad",
    headerDigest: createHash("sha256").update(json).digest("hex"),
    message: "out-of-file ASAR entry dir/bad",
  });
});

test("lets callers check a packed member the way readPacked would despite a fault", async () => {
  const json = Buffer.from(
    JSON.stringify({
      files: {
        bad: { size: 2, offset: "0" },
        dir: { files: {} },
        ok: { size: 1, offset: "0", link: "stray" },
        zero: { size: 0, offset: "0", unpacked: true },
      },
    }),
  );
  const framed = frame(json);
  const reads = memory(Buffer.concat([framed, Buffer.from("x")]));
  const error = await readAsar(reads.file, framed.length + 1).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(AsarMemberError);
  if (!(error instanceof AsarMemberError)) return;
  expect(error.member).toBe("bad");
  expect(() => error.checkPacked("ok", 1)).not.toThrow();
  expect(() => error.checkPacked("ok", 0)).toThrow("invalid packed ASAR entry ok");
  expect(() => error.checkPacked("bad", 2)).toThrow("out-of-file ASAR entry bad");
  expect(() => error.checkPacked("zero", 1)).toThrow("invalid packed ASAR entry zero");
  expect(() => error.checkPacked("dir", 1)).toThrow("invalid packed ASAR entry dir");
  expect(() => error.checkPacked("none", 1)).toThrow("missing ASAR entry none");
  expect(reads.positions).toEqual([0, 16]);
});

test("rejects invalid framing, extents and UTF-8", async () => {
  const invalidUtf8 = frame(Buffer.from([255]));
  const badPrefix = Buffer.from(invalidUtf8);
  badPrefix.writeUInt32LE(5);
  const bad = memory(badPrefix);
  await expect(readAsar(bad.file, badPrefix.length)).rejects.toThrow("invalid ASAR header lengths");
  expect(bad.positions).toEqual([0]);
  const utf = memory(invalidUtf8);
  await expect(readAsar(utf.file, invalidUtf8.length)).rejects.toThrow();
  expect(utf.positions).toEqual([0, 16]);
  for (const size of [15, NaN, Infinity, -1, 16.5, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(readAsar(utf.file, size)).rejects.toThrow("invalid ASAR header lengths");
  }
  expect(utf.positions).toEqual([0, 16]);
});

test("reads literal bytes without integrity and keeps detached edits out of validated ranges", async () => {
  const framed = frame(
    Buffer.from(
      JSON.stringify({
        files: { x: { size: 2, offset: "0", extra: "preserved" }, zero: { size: 0, offset: "2" } },
      }),
    ),
  );
  const { file, positions } = memory(Buffer.concat([framed, Buffer.from("hi")]), 1);
  const reader = await readAsar(file, framed.length + 2);
  const editor = reader.copyHeader();
  expect(editor.entryAt("x")).toEqual({ size: 2, offset: "0", extra: "preserved" });
  editor.entryAt("x").offset = "100";
  reader.entryAt("x").offset = "200";
  expect(reader.entryAt("x").offset).toBe("0");
  positions.length = 0;
  for (const cap of [1, -1, NaN, Infinity, 2.5, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(reader.readPacked("x", cap)).rejects.toThrow("invalid packed");
  }
  await expect(reader.readPacked("missing", 2)).rejects.toThrow("missing ASAR entry");
  expect(await reader.readPacked("zero", 0)).toEqual(Buffer.alloc(0));
  expect(positions).toEqual([]);
  expect(await reader.readPacked("x", 2)).toEqual(Buffer.from("hi"));
  expect(positions).toEqual([framed.length, framed.length + 1]);
  await expect(readRange(file, framed.length, 3)).rejects.toThrow("truncated read");
});

test("reads at an offset above signed 32-bit range", async () => {
  const offset = 2 ** 31 + 1;
  const framed = frame(
    Buffer.from(JSON.stringify({ files: { x: { size: 1, offset: String(offset) } } })),
  );
  const start = framed.length + offset;
  const { file, positions } = memory(framed, Infinity, start);
  const reader = await readAsar(file, start + 1);
  expect(await reader.readPacked("x", 1)).toEqual(Buffer.from("x"));
  expect(positions).toEqual([0, 16, start]);
});

test("handles deep and wide directories and deep unknown metadata without call-stack depth", async () => {
  const depth = 100_000;
  const tree = `${'{"files":{"d":'.repeat(depth)}{"files":{}}${"}}".repeat(depth)}`;
  const metadata = `${"[".repeat(depth)}${"]".repeat(depth)}`;
  const wide = Array.from({ length: 150_000 }, (_, index) => `"w${index}":{"files":{}}`).join(",");
  const json = `{"files":{"wide":{"files":{${wide}}},"x":{"size":2,"offset":"0","integrity":{"algorithm":"SHA256","hash":"h","blockSize":2,"blocks":["b"]},"extra":${metadata}},"deep":${tree}}}`;
  const framed = frame(Buffer.from(json));
  const { file } = memory(Buffer.concat([framed, Buffer.from("hi")]));
  const reader = await readAsar(file, framed.length + 2);
  expect(reader.entryAt("x")).toEqual({
    size: 2,
    offset: "0",
    integrity: { algorithm: "SHA256", hash: "h", blockSize: 2, blocks: ["b"] },
  });
  expect(await reader.readPacked("x", 2)).toEqual(Buffer.from("hi"));
});

test("reports the first fault in pre-order across sibling directories", async () => {
  const json = JSON.stringify({
    files: {
      a: { files: { b: { size: -1 }, c: { size: 1, offset: "x" } } },
      d: { files: { e: null } },
      "..": { files: {} },
    },
  });
  const framed = frame(Buffer.from(json));
  const { file } = memory(framed);
  await expect(readAsar(file, framed.length)).rejects.toThrow("invalid packed ASAR entry a/b");
});

test("refuses an empty root component name", async () => {
  const framed = frame(Buffer.from(JSON.stringify({ files: { "": { files: {} } } })));
  await expect(readAsar(memory(framed).file, framed.length)).rejects.toThrow(
    "invalid ASAR component ",
  );
});
