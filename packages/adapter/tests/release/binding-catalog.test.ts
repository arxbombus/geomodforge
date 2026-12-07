import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  type BindingEntry,
  bindingCatalog,
  looseWorkerPath,
  matchBindings,
  packedPaths,
} from "../../src/release/binding-catalog.ts";
import { readBindingSources } from "../../src/release/binding-sources.ts";
import { supportedRelease } from "../../src/release/release-profile.ts";

function makeSources(entries: readonly BindingEntry[] = bindingCatalog) {
  const texts = new Map<BindingEntry["source"]["path"], string>(
    ([...packedPaths, looseWorkerPath] as const).map((path) => [path, "\u00e9\n"] as const),
  );
  for (const { source, literal } of entries) {
    texts.set(source.path, `${texts.get(source.path)}${literal}\n`);
  }
  return new Map([...texts].map(([path, text]) => [path, Buffer.from(text)] as const));
}

test("returns catalog-ordered byte ranges with exclusive ends", () => {
  const sources = makeSources();
  const result = matchBindings(sources);
  expect(new Set(bindingCatalog.map(({ name }) => name)).size).toBe(23);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("Expected a complete inventory");
  const offsets = new Map([...sources.keys()].map((path) => [path, 3]));
  for (const [index, { name, source, literal }] of bindingCatalog.entries()) {
    const startByte = offsets.get(source.path) ?? 3;
    const endByte = startByte + Buffer.byteLength(literal);
    expect(result.inventory[index]).toEqual({ name, source, startByte, endByte });
    offsets.set(source.path, endByte + 1);
  }
});

test.each(bindingCatalog)("reports zero or two matches for $name", (entry) => {
  const { name, source } = entry;
  const withoutEntry = bindingCatalog.filter((candidate) => candidate !== entry);
  for (const duplicates of [0, 2]) {
    const sources = makeSources([...withoutEntry, ...Array<BindingEntry>(duplicates).fill(entry)]);
    expect(matchBindings(sources)).toEqual({
      ok: false,
      failures: [{ name, source, expected: 1, actual: duplicates }],
    });
  }
});

test("scopes matches to the specified source and reports all failures in catalog order", () => {
  const [first, second, ...remaining] = bindingCatalog;
  if (!first || !second) throw new Error("Expected at least two bindings");
  const sources = makeSources([
    ...remaining,
    { ...first, source: { kind: "loose", path: looseWorkerPath } },
    second,
    second,
  ]);
  expect(matchBindings(sources)).toEqual({
    ok: false,
    failures: [
      { name: first.name, source: first.source, expected: 1, actual: 0 },
      { name: second.name, source: second.source, expected: 1, actual: 2 },
    ],
  });
});

test("counts overlapping byte signatures", () => {
  const source = { kind: "packed", path: packedPaths[0] } as const;
  expect(
    matchBindings(new Map([[source.path, Buffer.from("ababa")]]), [
      { name: "overlap", source, literal: "aba" },
    ]),
  ).toEqual({
    ok: false,
    failures: [{ name: "overlap", source, expected: 1, actual: 2 }],
  });
});

function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("reads only the specified ASAR and loose ranges and rejects truncation", async () => {
  const root = await mkdtemp(join(tmpdir(), "binding-catalog-"));
  try {
    const archivePath = join(root, "fixture.asar");
    const [main, preload, renderer, worker] = ["main", "preload", "renderer", "worker"].map(
      (text) => Buffer.from(text),
    ) as [Buffer, Buffer, Buffer, Buffer];
    const packed = (bytes: Buffer, offset: number) => ({
      size: bytes.length,
      offset: String(offset),
      integrity: { algorithm: "SHA256", hash: hash(bytes) },
    });
    const json = Buffer.from(
      JSON.stringify({
        files: {
          electron: {
            files: {
              "main.js": packed(main, 1),
              "preload.js": packed(preload, 1 + main.length),
            },
          },
          renderer: {
            files: {
              "app.bundle.js": packed(renderer, 1 + main.length + preload.length),
              "simulation-worker.bundle.js": { unpacked: true, size: worker.length },
            },
          },
        },
      }),
    );
    const paddedSize = Math.ceil(json.length / 4) * 4;
    const header = Buffer.alloc(16 + paddedSize);
    header.writeUInt32LE(4, 0);
    header.writeUInt32LE(8 + paddedSize, 4);
    header.writeUInt32LE(4 + paddedSize, 8);
    header.writeInt32LE(json.length, 12);
    json.copy(header, 16);
    const archive = Buffer.concat([header, Buffer.from("!"), main, preload, renderer]);
    const profile = {
      ...supportedRelease,
      asar: {
        path: "fixture.asar",
        sha256: hash(archive),
        sizeBytes: archive.length,
        headerJsonSha256: hash(json),
      },
      looseWorker: { path: looseWorkerPath, sizeBytes: worker.length, sha256: hash(worker) },
    };

    await mkdir(join(root, "resources/app.asar.unpacked/renderer"), { recursive: true });
    await writeFile(join(root, looseWorkerPath), worker);
    await writeFile(archivePath, archive);
    expect(await readBindingSources(root, profile)).toEqual(
      new Map([
        [packedPaths[0], main],
        [packedPaths[1], preload],
        [packedPaths[2], renderer],
        [looseWorkerPath, worker],
      ]),
    );

    await writeFile(archivePath, archive.subarray(0, -1));
    await expect(readBindingSources(root, profile)).rejects.toThrow(/Read error.*size mismatch/);
    await expect(
      readBindingSources(root, {
        ...profile,
        asar: { ...profile.asar, sizeBytes: archive.length - 1 },
      }),
    ).rejects.toThrow(/Read error.*out-of-file ASAR entry renderer\/app\.bundle\.js/);

    await writeFile(archivePath, archive.subarray(0, 15));
    await expect(
      readBindingSources(root, {
        ...profile,
        asar: { ...profile.asar, sizeBytes: 15 },
      }),
    ).rejects.toThrow(/Read error.*truncated read/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
