import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  bindingCatalog,
  looseWorkerPath,
  packedPaths,
  workerEntryPath,
} from "../src/binding-catalog.ts";
import { sha256 } from "../src/binding-sources.ts";
import { classifyPreflight, classifyWithProfile } from "../src/read-only-preflight.ts";
import { type releaseProfile, supportedRelease } from "../src/release-profile.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function inputs() {
  const gameRoot = await mkdtemp(join(tmpdir(), "modkit-preflight-"));
  roots.push(gameRoot);
  return { gameRoot, manifestPath: join(gameRoot, "manifest.acf") };
}

function peImage(integrity: releaseProfile["archiveIntegrity"], digest: string) {
  const image = Buffer.alloc(1024);
  image.write("MZ");
  image.writeUInt32LE(64, 60);
  image.writeUInt32LE(0x4550, 64);
  image.writeUInt16LE(supportedRelease.executable.peMachine, 68);
  image.writeUInt16LE(1, 70);
  image.writeUInt16LE(136, 84);
  image.writeUInt16LE(0x20b, 88);
  image.writeUInt32LE(3, 196);
  image.writeUInt32LE(4096, 216);
  image.writeUInt32LE(512, 220);
  image.writeUInt32LE(4096, 236);
  image.writeUInt32LE(512, 240);
  image.writeUInt32LE(512, 244);
  const resource = image.subarray(512);
  for (const [offset, key, target] of [
    [0, 0x80000060, 0x80000018],
    [24, 0x80000080, 0x80000030],
    [48, integrity.languageId, 72],
  ] as const) {
    resource.writeUInt16LE(1, offset + (key >= 0x80000000 ? 12 : 14));
    resource.writeUInt32LE(key, offset + 16);
    resource.writeUInt32LE(target, offset + 20);
  }
  for (const [offset, label] of [
    [96, integrity.resourceType],
    [128, integrity.resourceName],
  ] as const) {
    resource.writeUInt16LE(label.length, offset);
    resource.write(label, offset + 2, "utf16le");
  }
  const payload = JSON.stringify([
    { file: integrity.archivePath, alg: integrity.algorithm, value: digest },
  ]);
  resource.writeUInt32LE(4096 + 160, 72);
  resource.writeUInt32LE(Buffer.byteLength(payload), 76);
  resource.write(payload, 160);
  return image;
}

async function fixture(
  options: { duplicate?: boolean; badIntegrity?: boolean; editedAsar?: boolean } = {},
) {
  const paths = await inputs();
  const version = "0.0.1";
  const manifest = Buffer.from('"AppState" { "appid" "1" "buildid" "2" }');
  const bindingBytes = (path: string) =>
    Buffer.from(
      bindingCatalog
        .filter((entry) => entry.source.path === path)
        .flatMap((entry, index) =>
          options.duplicate && path === packedPaths[0] && index === 0
            ? [entry.literal, entry.literal]
            : [entry.literal],
        )
        .join("\n"),
    );
  const worker = bindingBytes(looseWorkerPath);
  type Entry = {
    files?: Record<string, Entry>;
    size?: number;
    offset?: string;
    unpacked?: boolean;
    integrity?: { algorithm: string; hash: string };
  };
  const header: Entry = { files: {} };
  function add(path: string, entry: Entry) {
    const parts = path.split("/");
    const basename = parts.pop();
    if (!basename) throw new Error("empty synthetic path");
    let directory = header;
    for (const part of parts) {
      directory.files ??= {};
      directory = directory.files[part] ??= { files: {} };
    }
    directory.files ??= {};
    directory.files[basename] = entry;
  }
  const parts: Buffer[] = [];
  let offset = 0;
  for (const [path, bytes] of [
    ...packedPaths.map((path) => [path, bindingBytes(path)] as const),
    ["package.json", Buffer.from(JSON.stringify({ version }))],
    ["unrelated.txt", Buffer.from("A")],
  ] as const) {
    add(path, {
      size: bytes.length,
      offset: String(offset),
      integrity: { algorithm: "SHA256", hash: sha256(bytes) },
    });
    parts.push(bytes);
    offset += bytes.length;
  }
  add(workerEntryPath, { size: worker.length, unpacked: true });
  const json = Buffer.from(JSON.stringify(header));
  const headerDigest = sha256(json);
  const headerBytes = Buffer.alloc(16 + Math.ceil(json.length / 4) * 4);
  headerBytes.writeUInt32LE(4);
  headerBytes.writeUInt32LE(headerBytes.length - 8, 4);
  headerBytes.writeUInt32LE(headerBytes.length - 12, 8);
  headerBytes.writeUInt32LE(json.length, 12);
  json.copy(headerBytes, 16);
  const asar = Buffer.concat([headerBytes, ...parts]);
  const archiveIntegrity = { ...supportedRelease.archiveIntegrity, value: headerDigest };
  const executable = peImage(
    archiveIntegrity,
    options.badIntegrity ? "0".repeat(64) : headerDigest,
  );
  const fingerprint = (path: string, bytes: Buffer) => ({
    path,
    sizeBytes: bytes.length,
    sha256: sha256(bytes),
  });
  const profile: releaseProfile = {
    ...supportedRelease,
    gameVersion: version,
    steam: { appId: "1", buildId: "2", manifest: fingerprint("manifest.acf", manifest) },
    executable: {
      ...fingerprint("fixture.exe", executable),
      peMachine: supportedRelease.executable.peMachine,
    },
    asar: { ...fingerprint("resources/app.asar", asar), headerJsonSha256: headerDigest },
    looseWorker: fingerprint(looseWorkerPath, worker),
    archiveIntegrity,
  };
  if (options.editedAsar) asar[asar.length - 1] = 66;
  for (const [path, bytes] of [
    [paths.manifestPath, manifest],
    [join(paths.gameRoot, profile.executable.path), executable],
    [join(paths.gameRoot, profile.asar.path), asar],
    [join(paths.gameRoot, profile.looseWorker.path), worker],
  ] as const) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }
  return { paths, profile };
}

test("classifies a complete synthetic image", async () => {
  const { paths, profile } = await fixture();
  const result = await classifyWithProfile(paths, profile);
  expect(result.status).toBe("clean");
  if (result.status === "clean") expect(result.bindings).toHaveLength(23);
});

test("reports duplicate binding after matching synthetic fingerprints and integrity", async () => {
  const { paths, profile } = await fixture({ duplicate: true });
  expect(await classifyWithProfile(paths, profile)).toMatchObject({
    status: "refused",
    reason: "binding-cardinality",
    binding: "main-scheme",
    path: packedPaths[0],
    expected: 1,
    observed: 2,
  });
});

test("refuses an unrelated same-length packed entry edit", async () => {
  const { paths, profile } = await fixture({ editedAsar: true });
  expect(await classifyWithProfile(paths, profile)).toMatchObject({
    status: "refused",
    reason: "fingerprint-mismatch",
    path: join(paths.gameRoot, profile.asar.path),
    expected: profile.asar.sha256,
  });
});

test("refuses a pinned executable whose integrity resource disagrees with the header", async () => {
  const { paths, profile } = await fixture({ badIntegrity: true });
  expect(await classifyWithProfile(paths, profile)).toMatchObject({
    status: "refused",
    reason: "integrity-mismatch",
    path: join(paths.gameRoot, profile.executable.path),
    expected: profile.asar.headerJsonSha256,
    observed: "0".repeat(64),
  });
});

test("refuses a missing or ambiguous manifest", async () => {
  const paths = await inputs();
  expect(await classifyPreflight(paths)).toMatchObject({
    status: "refused",
    reason: "missing-input",
    path: paths.manifestPath,
  });
  await writeFile(
    paths.manifestPath,
    '"AppState" { "appid" "940230" "AppID" "940230" "buildid" "27160664" }',
  );
  expect(await classifyPreflight(paths)).toMatchObject({
    status: "refused",
    reason: "malformed-input",
    path: paths.manifestPath,
  });
});
