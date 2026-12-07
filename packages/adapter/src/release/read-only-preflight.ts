import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, open, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readPe } from "../integrity/pe-integrity.ts";
import { type BindingRange, looseWorkerPath, matchBindings } from "./binding-catalog.ts";
import {
  checkValue,
  decode,
  InputMismatch,
  readAsar,
  readPackedBindings,
  readRange,
  readWorker,
  sha256,
} from "./binding-sources.ts";
import { type releaseProfile, supportedRelease } from "./release-profile.ts";

type Inputs = { gameRoot: string; manifestPath: string };
type Reason =
  | "unsupported-identity"
  | "fingerprint-mismatch"
  | "integrity-mismatch"
  | "binding-cardinality"
  | "missing-input"
  | "malformed-input"
  | "unreadable-input"
  | "input-changed";

export type PreflightResult =
  | {
      status: "clean";
      release: {
        gameVersion: string;
        platform: string;
        arch: string;
        appId: string;
        buildId: string;
      };
      bindings: readonly BindingRange[];
    }
  | {
      status: "refused";
      reason: Reason;
      path: string;
      detail: string;
      binding?: string;
      expected?: string | number;
      observed?: string | number;
    };

function steamIdentity(bytes: Buffer) {
  const tokens = decode(bytes).matchAll(/\s*("(?:[^"\\]|\\.)*"|[{}]|\S)/gy);
  const next = () => tokens.next().value?.[1];
  function object(depth: number): Map<string, unknown> {
    if (depth > 32) throw new Error("manifest nesting exceeds limit");
    const fields = new Map<string, unknown>();
    for (let key = next(); key !== "}"; key = next()) {
      if (!key?.startsWith('"') || key.length < 2) throw new Error("invalid manifest key");
      key = key.slice(1, -1).toLowerCase();
      if (fields.has(key)) throw new Error(`duplicate manifest key ${key}`);
      const value = next();
      if (value === "{") fields.set(key, object(depth + 1));
      else if (value?.startsWith('"') && value.length >= 2) fields.set(key, value.slice(1, -1));
      else throw new Error("invalid manifest value");
    }
    return fields;
  }
  if (next()?.toLowerCase() !== '"appstate"' || next() !== "{") {
    throw new Error("invalid AppState manifest");
  }
  const data = object(0);
  const appId = data.get("appid");
  const buildId = data.get("buildid");
  if (
    next() !== undefined ||
    typeof appId !== "string" ||
    !/^\d+$/.test(appId) ||
    typeof buildId !== "string" ||
    !/^\d+$/.test(buildId)
  )
    throw new Error("invalid Steam identity");
  return { appId, buildId };
}

export async function verifyPinnedManifest(
  file: FileHandle,
  size: number,
  profile: releaseProfile,
  checkingFingerprint = () => {},
) {
  if (size > 1024 * 1024) throw new Error("manifest exceeds size limit");
  const bytes = await readRange(file, 0, size);
  const identity = steamIdentity(bytes);
  checkValue(profile.steam.appId, identity.appId, "Steam app ID");
  checkValue(profile.steam.buildId, identity.buildId, "Steam build ID");
  checkingFingerprint();
  checkValue(profile.steam.manifest.sizeBytes, size, "manifest size");
  checkValue(profile.steam.manifest.sha256, sha256(bytes), "manifest SHA-256");
  return identity;
}

async function fingerprint(
  file: FileHandle,
  size: number,
  expected: { sizeBytes: number; sha256: string },
) {
  checkValue(expected.sizeBytes, size, "file size");
  const digest = createHash("sha256");
  for await (const chunk of file.createReadStream({
    start: 0,
    end: size - 1,
    autoClose: false,
    highWaterMark: 1024 * 1024,
  })) {
    digest.update(chunk);
  }
  checkValue(expected.sha256, digest.digest("hex"), "whole-file SHA-256");
}

export function classifyPreflight(inputs: Inputs): Promise<PreflightResult> {
  return classifyWithProfile(inputs, supportedRelease);
}

export function sameFileSnapshot(before: BigIntStats, after: BigIntStats) {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeNs === after.mtimeNs &&
    before.ctimeNs === after.ctimeNs
  );
}

/** Adapter-internal classifier with optional snapshots for the installer transaction. */
export async function classifyWithProfile(
  inputs: Inputs,
  profile: releaseProfile,
  snapshots?: Map<string, BigIntStats>,
): Promise<PreflightResult> {
  let path = resolve(inputs.manifestPath);
  let mismatch: Reason = "unsupported-identity";
  const handles: FileHandle[] = [];
  const verifyUnchanged: Array<() => Promise<void>> = [];

  async function input(inputPath: string) {
    path = inputPath;
    const file = await open(path, "r");
    handles.push(file);
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error("invalid regular file");
    verifyUnchanged.push(async () => {
      path = inputPath;
      if (
        !sameFileSnapshot(before, await file.stat({ bigint: true })) ||
        !sameFileSnapshot(before, await stat(inputPath, { bigint: true }))
      ) {
        throw new Error("input changed during scan");
      }
      snapshots?.set(inputPath, before);
    });
    return { file, size: Number(before.size) };
  }

  try {
    const manifest = await input(path);
    const { appId, buildId } = await verifyPinnedManifest(
      manifest.file,
      manifest.size,
      profile,
      () => {
        mismatch = "fingerprint-mismatch";
      },
    );

    mismatch = "unsupported-identity";
    const executablePath = resolve(inputs.gameRoot, profile.executable.path);
    const executable = await input(executablePath);
    const pe = await readPe(executable.file, executable.size);
    checkValue(profile.executable.peMachine, pe.machine, "PE machine");

    const archivePath = join(resolve(inputs.gameRoot), profile.asar.path);
    const archive = await input(archivePath);
    const asar = await readAsar(archive.file, archive.size);
    mismatch = "integrity-mismatch";
    const pkg: unknown = JSON.parse(decode(await asar.readPacked("package.json", 1024 * 1024)));
    if (!pkg || typeof pkg !== "object" || !("version" in pkg) || typeof pkg.version !== "string") {
      throw new Error("invalid package.json version");
    }
    mismatch = "unsupported-identity";
    checkValue(profile.gameVersion, pkg.version, "game version");

    mismatch = "fingerprint-mismatch";
    path = executablePath;
    await fingerprint(executable.file, executable.size, profile.executable);
    path = archivePath;
    await fingerprint(archive.file, archive.size, profile.asar);
    const worker = await input(join(resolve(inputs.gameRoot), profile.looseWorker.path));
    const workerBytes = await readWorker(worker.file, worker.size, profile);

    mismatch = "integrity-mismatch";
    path = executablePath;
    await pe.checkIntegrity(profile.archiveIntegrity, asar.headerDigest);
    path = archivePath;
    const sources = await readPackedBindings(asar, profile);
    sources.set(looseWorkerPath, workerBytes);
    const bindings = matchBindings(sources);

    mismatch = "input-changed";
    for (const verify of verifyUnchanged) await verify();
    if (!bindings.ok) {
      const [failure] = bindings.failures;
      if (!failure) throw new Error("missing binding diagnostic");
      return {
        status: "refused",
        reason: "binding-cardinality",
        path: failure.source.path,
        detail: "binding match count mismatch",
        binding: failure.name,
        expected: failure.expected,
        observed: failure.actual,
      };
    }
    return {
      status: "clean",
      release: {
        gameVersion: pkg.version,
        platform: profile.platform,
        arch: profile.arch,
        appId,
        buildId,
      },
      bindings: bindings.inventory,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof InputMismatch) {
      return {
        status: "refused",
        reason: mismatch,
        path,
        detail,
        expected: error.expected,
        observed: error.observed,
      };
    }
    const reason =
      mismatch === "input-changed"
        ? mismatch
        : code === "ENOENT" || code === "ENOTDIR"
          ? "missing-input"
          : code
            ? "unreadable-input"
            : "malformed-input";
    return { status: "refused", reason, path, detail };
  } finally {
    await Promise.allSettled(handles.map((file) => file.close()));
  }
}
