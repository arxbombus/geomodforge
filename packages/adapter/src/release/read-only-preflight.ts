import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, open, realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readPe } from "../integrity/pe-integrity.ts";
import { CodeSignatureError, checkCodeSignature } from "../platform/macos/code-signature.ts";
import { findInterruptedProbe } from "../platform/macos/interrupted-probe.ts";
import { verifyArm64MachO } from "../platform/macos/mach-o.ts";
import { macRelease } from "../platform/macos/release-profile.ts";
import { checkValue, detail, InputMismatch } from "../shared/install-errors.ts";
import { type BindingRange, looseWorkerPath, matchBindings } from "./binding-catalog.ts";
import {
  AsarMemberError,
  decode,
  readAsar,
  readPackedBindings,
  readRange,
  readWorker,
  sha256,
  verifyArchiveIdentity,
} from "./binding-sources.ts";
import { installRoles, rolePin } from "./install-roles.ts";
import { type releaseProfile, supportedRelease } from "./release-profile.ts";

import { readSteamFields } from "./steam-fields.ts";

const packageLimit = 1024 * 1024;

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
  const data = readSteamFields(bytes, "appstate");
  const appId = data.get("appid");
  const buildId = data.get("buildid");
  if (
    typeof appId !== "string" ||
    !/^\d+$/.test(appId) ||
    typeof buildId !== "string" ||
    !/^\d+$/.test(buildId)
  )
    throw new Error("invalid Steam identity");
  return { appId, buildId, installDirectory: data.get("installdir") };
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
  if (profile.bundle) {
    checkValue(
      profile.bundle.installDirectory,
      String(identity.installDirectory),
      "Steam install directory",
    );
    return identity;
  }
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
  const result = await scan(inputs, profile, snapshots);
  if ("build" in result) throw new Error("unexpected baseline");
  return result;
}

export async function verifyMacBaseline(
  inputs: Inputs,
  profile: releaseProfile = macRelease,
  signature = checkCodeSignature,
) {
  const result = await scan(inputs, profile, undefined, signature);
  if ("build" in result) return result;
  return { reason: result.status === "refused" ? result.reason : "malformed-input" };
}

type MacBaseline = {
  build: {
    keyVersion: 1;
    gameVersion: string;
    store: { kind: "steam"; appId: string; buildId: string };
    target: { platform: string; arch: string };
    pristine: Record<
      "asar" | "worker" | "executable" | "plist" | "seal",
      { sizeBytes: number; sha256: string }
    >;
  };
  asarHeaderSha256: string;
};

async function scan(
  inputs: Inputs,
  profile: releaseProfile,
  snapshots?: Map<string, BigIntStats>,
  baselineSignature?: typeof checkCodeSignature,
): Promise<PreflightResult | MacBaseline> {
  let path = resolve(inputs.manifestPath);
  let mismatch: Reason = "unsupported-identity";
  const root = resolve(inputs.gameRoot);
  const handles: FileHandle[] = [];
  const verifyUnchanged: Array<() => Promise<void>> = [];

  async function input(inputPath: string) {
    path = inputPath;
    if (profile.bundle && (await realpath(path)) !== path) {
      throw new Error("Redirected bundle or manifest input.");
    }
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
    if (baselineSignature && !profile.bundle) throw new Error("missing bundle profile");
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
    const pe = profile.bundle ? undefined : await readPe(executable.file, executable.size);
    if (pe) {
      checkValue(profile.executable.peMachine, pe.machine, "PE machine");
    } else {
      await verifyArm64MachO(executable.file);
    }

    const archivePath = join(resolve(inputs.gameRoot), profile.asar.path);
    const archive = await input(archivePath);
    const checkFingerprints = async () => {
      mismatch = "fingerprint-mismatch";
      path = executablePath;
      await fingerprint(executable.file, executable.size, profile.executable);
      path = archivePath;
      await fingerprint(archive.file, archive.size, profile.asar);
    };
    const asar = await readAsar(archive.file, archive.size).catch(async (cause: unknown) => {
      if (!(cause instanceof AsarMemberError)) throw cause;
      // The identity source is reported first, as its lookup would report it. Once it is
      // reachable, a fault elsewhere in the header must not mask the whole-file fingerprint.
      cause.checkPacked("package.json", packageLimit);
      await checkFingerprints();
      throw cause;
    });
    mismatch = "integrity-mismatch";
    const pkg: unknown = JSON.parse(decode(await asar.readPacked("package.json", packageLimit)));
    if (!pkg || typeof pkg !== "object" || !("version" in pkg) || typeof pkg.version !== "string") {
      throw new Error("invalid package.json version");
    }
    mismatch = "unsupported-identity";
    checkValue(profile.gameVersion, pkg.version, "game version");

    await checkFingerprints();
    const worker = await input(join(resolve(inputs.gameRoot), profile.looseWorker.path));
    const workerBytes = await readWorker(worker.file, worker.size, profile);

    mismatch = "integrity-mismatch";
    path = executablePath;
    await pe?.checkIntegrity(profile.archiveIntegrity, asar.headerDigest);
    if (profile.bundle) {
      mismatch = "fingerprint-mismatch";
      for (const role of [profile.bundle.plist, profile.bundle.seal]) {
        const member = await input(join(root, role.path));
        await fingerprint(member.file, member.size, role);
      }
      path = join(root, profile.bundle.path);
      const probe = await findInterruptedProbe(
        installRoles(profile).flatMap((role) => {
          const pin = rolePin(profile, role);
          return pin ? [join(root, pin.path)] : [];
        }),
      );
      if (probe) {
        return {
          status: "refused",
          reason: "input-changed",
          path: probe,
          detail:
            "Possible interrupted installer writability probe. Stop all installers, then remove this entry only if you confirm it came from the interrupted installer. Otherwise use Steam Verify integrity to restore the bundle. Rerun install afterward.",
        };
      }
      await (baselineSignature ?? checkCodeSignature)(path);
      if (baselineSignature) {
        path = archivePath;
        mismatch = "integrity-mismatch";
        verifyArchiveIdentity(asar, profile);
        mismatch = "input-changed";
        for (const verify of verifyUnchanged) await verify();
        const pin = ({ sizeBytes, sha256 }: { sizeBytes: number; sha256: string }) => ({
          sizeBytes,
          sha256,
        });
        return {
          build: {
            keyVersion: 1,
            gameVersion: pkg.version,
            store: { kind: "steam", appId, buildId },
            target: { platform: profile.platform, arch: profile.arch },
            pristine: {
              asar: pin(profile.asar),
              worker: pin(profile.looseWorker),
              executable: pin(profile.executable),
              plist: pin(profile.bundle.plist),
              seal: pin(profile.bundle.seal),
            },
          },
          asarHeaderSha256: asar.headerDigest,
        };
      }
    }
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
    const message = detail(error);
    if (error instanceof CodeSignatureError) {
      return {
        status: "refused",
        reason: error.invalidSeal ? "input-changed" : "unreadable-input",
        path,
        detail: message,
      };
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof InputMismatch) {
      return {
        status: "refused",
        reason: mismatch,
        path,
        detail: message,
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
    return { status: "refused", reason, path, detail: message };
  } finally {
    await Promise.allSettled(handles.map((file) => file.close()));
  }
}
