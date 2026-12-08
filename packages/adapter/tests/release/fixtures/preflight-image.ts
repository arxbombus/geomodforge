import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  bindingCatalog,
  looseWorkerPath,
  packedPaths,
  workerEntryPath,
} from "../../../src/release/binding-catalog.ts";
import { sha256 } from "../../../src/release/binding-sources.ts";
import { classifyWithProfile } from "../../../src/release/read-only-preflight.ts";
import { type releaseProfile, supportedRelease } from "../../../src/release/release-profile.ts";
import type { checkedTarget } from "../../../src/transaction/install-transaction.ts";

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

export async function fixture(
  paths: { gameRoot: string; manifestPath: string },
  options: {
    duplicate?: boolean;
    selectedCount?: 0 | 2;
    multiBlock?: boolean;
    transformWorker?: (bytes: Buffer) => Buffer;
    badIntegrity?: boolean;
    editedAsar?: boolean;
    transformHeader?: (json: string) => string;
  } = {},
) {
  const version = "0.0.1";
  const manifest = Buffer.from('"AppState" { "appid" "1" "buildid" "2" }');
  const bindingBytes = (path: string) =>
    Buffer.from(
      bindingCatalog
        .filter((entry) => entry.source.path === path)
        .flatMap((entry, index) =>
          entry.name === "main-game-window" && options.selectedCount !== undefined
            ? Array<string>(options.selectedCount).fill(entry.literal)
            : options.duplicate && path === packedPaths[0] && index === 0
              ? [entry.literal, entry.literal]
              : [entry.literal],
        )
        .join("\n") +
        (options.multiBlock && path === packedPaths[2] ? " ".repeat(4 * 1024 * 1024) : ""),
    );
  const workerBindings = bindingBytes(looseWorkerPath);
  const worker = options.transformWorker?.(workerBindings) ?? workerBindings;
  type Entry = {
    files?: Record<string, Entry>;
    size?: number;
    offset?: string;
    unpacked?: boolean;
    integrity?: { algorithm: string; hash: string; blockSize: number; blocks: string[] };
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
    const blockSize = 4 * 1024 * 1024;
    const blocks = [];
    for (let start = 0; start < bytes.length; start += blockSize) {
      blocks.push(sha256(bytes.subarray(start, start + blockSize)));
    }
    add(path, {
      size: bytes.length,
      offset: String(offset),
      integrity: { algorithm: "SHA256", hash: sha256(bytes), blockSize, blocks },
    });
    parts.push(bytes);
    offset += bytes.length;
  }
  add(workerEntryPath, { size: worker.length, unpacked: true });
  const serialized = JSON.stringify(header);
  const json = Buffer.from(options.transformHeader?.(serialized) ?? serialized);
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

export async function checkedFixture(
  paths: Pick<checkedTarget, "gameRoot" | "manifestPath">,
  profile: checkedTarget["profile"],
): Promise<checkedTarget> {
  const preflight = await classifyWithProfile(paths, profile);
  if (preflight.status !== "clean") throw new Error(JSON.stringify(preflight));
  const executable = join(paths.gameRoot, profile.executable.path);
  const asar = join(paths.gameRoot, profile.asar.path);
  const worker = join(paths.gameRoot, profile.looseWorker.path);
  return {
    ...paths,
    profile,
    preflight,
    executable,
    asar,
    worker,
    rootSnapshot: await stat(paths.gameRoot, { bigint: true }),
    executableSnapshot: await stat(executable, { bigint: true }),
    asarSnapshot: await stat(asar, { bigint: true }),
    workerSnapshot: await stat(worker, { bigint: true }),
  };
}
