import { randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  detail,
  errorCode,
  pathKey,
  realpath,
  refusal,
  unlinkOwnedFile,
  withInstallerLock,
} from "./installer-lock.ts";
import {
  classifyWithProfile,
  type PreflightResult,
  sameFileSnapshot,
} from "./read-only-preflight.ts";
import { type releaseProfile, supportedRelease } from "./release-profile.ts";
import { inspectGameState } from "./windows-game-state.ts";

type inputs = { gameRoot: string; manifestPath: string };
type options = {
  profile?: releaseProfile;
  lockDirectory?: string;
  gameState?: typeof inspectGameState;
  freeBytes?: (path: string) => Promise<bigint>;
  probeName?: () => string;
};
type checkedTarget = inputs & {
  executable: string;
  asar: string;
  worker: string;
  preflight: Extract<PreflightResult, { status: "clean" }>;
};

function inside(base: string, target: string) {
  const portion = relative(pathKey(base), pathKey(target));
  return (
    portion !== "" && portion !== ".." && !portion.startsWith(`..${sep}`) && !isAbsolute(portion)
  );
}

async function freeBytes(path: string) {
  const space = await statfs(path, { bigint: true });
  return space.bavail * space.bsize;
}

export async function withInstallTarget<T>(
  inputs: inputs,
  useTarget: (target: checkedTarget) => Promise<T>,
  options: options = {},
) {
  if (process.platform !== "win32") {
    return refusal("unsupported-platform", inputs.gameRoot, "The installer requires Windows.");
  }
  const profile = options.profile ?? supportedRelease;
  let inputPath = resolve(inputs.gameRoot);
  let gameRoot: string;
  let manifestPath: string;
  let identity: BigIntStats;
  let manifestIdentity: BigIntStats;
  try {
    gameRoot = await realpath(inputPath);
    identity = await stat(gameRoot, { bigint: true });
    if (!identity.isDirectory()) return refusal("missing-input", gameRoot, "Expected a directory.");
    const temp = await realpath(tmpdir());
    const configured = process.env.GEOMODKIT_SPECIMEN_ROOT;
    const specimen = configured ? await realpath(configured) : undefined;
    const inSpecimen = specimen !== undefined && inside(specimen, gameRoot);
    const master =
      inSpecimen &&
      relative(pathKey(specimen), pathKey(gameRoot)).split(sep)[0]?.startsWith("master-");
    if (master || (!inSpecimen && !inside(temp, gameRoot))) {
      return refusal(
        "target-out-of-scope",
        gameRoot,
        "Expected a disposable target under an allowed base.",
      );
    }
    inputPath = resolve(inputs.manifestPath);
    manifestPath = await realpath(inputPath);
    manifestIdentity = await stat(manifestPath, { bigint: true });
  } catch (error) {
    const code = errorCode(error);
    return refusal(
      code === "ENOENT" || code === "ENOTDIR" ? "missing-input" : "unreadable-input",
      inputPath,
      detail(error),
    );
  }
  const canonical = { gameRoot, manifestPath };
  const eligibility = await classifyWithProfile(canonical, profile);
  if (eligibility.status === "refused") return eligibility;

  async function recheckInputs() {
    let path = inputs.gameRoot;
    try {
      const root = await realpath(path);
      const current = await stat(root, { bigint: true });
      if (
        pathKey(root) !== pathKey(gameRoot) ||
        current.dev !== identity.dev ||
        current.ino !== identity.ino
      ) {
        throw new Error("Game root identity changed.");
      }
      path = inputs.manifestPath;
      const manifest = await realpath(path);
      const entry = await stat(manifest, { bigint: true });
      if (
        pathKey(manifest) !== pathKey(manifestPath) ||
        entry.dev !== manifestIdentity.dev ||
        entry.ino !== manifestIdentity.ino
      ) {
        throw new Error("Manifest path changed.");
      }
    } catch (error) {
      return refusal("input-changed", resolve(path), detail(error));
    }
  }

  async function checkPaths() {
    const changed = await recheckInputs();
    if (changed) return changed;
    let path = gameRoot;
    try {
      async function checkedPath(candidate: string, directory: boolean) {
        path = candidate;
        const canonical = await realpath(candidate);
        const entry = await stat(canonical, { bigint: true });
        const contained =
          inside(gameRoot, canonical) || (directory && pathKey(canonical) === pathKey(gameRoot));
        if (
          !contained ||
          entry.dev !== identity.dev ||
          !(directory ? entry.isDirectory() : entry.isFile())
        ) {
          throw new Error(
            "Target path is outside the root, on another volume, or has the wrong type.",
          );
        }
        return canonical;
      }
      async function targetFile(relativePath: string) {
        const candidate = join(gameRoot, relativePath);
        const file = await checkedPath(candidate, false);
        const parent = await checkedPath(dirname(candidate), true);
        const resolvedParent = await checkedPath(dirname(file), true);
        return { file, parents: [parent, resolvedParent] };
      }
      return {
        executable: await targetFile(profile.executable.path),
        asar: await targetFile(profile.asar.path),
        worker: await targetFile(profile.looseWorker.path),
      };
    } catch (error) {
      return refusal("invalid-target-path", path, detail(error));
    }
  }

  const query = options.gameState ?? inspectGameState;
  return withInstallerLock(
    gameRoot,
    async () => {
      const first = await checkPaths();
      if ("status" in first) return first;
      const state = await query(first.executable.file);
      if (state) return state;

      const snapshots = new Map<string, BigIntStats>();
      const preflight = await classifyWithProfile(canonical, profile, snapshots);
      if (preflight.status === "refused") return preflight;

      const targets = [
        [manifestPath, manifestPath],
        [join(gameRoot, profile.executable.path), first.executable.file],
        [join(gameRoot, profile.asar.path), first.asar.file],
        [join(gameRoot, profile.looseWorker.path), first.worker.file],
      ] as const;
      async function recheckVerifiedFiles() {
        for (const [path, expectedPath] of targets) {
          try {
            const currentPath = await realpath(path);
            const before = snapshots.get(path);
            if (
              pathKey(currentPath) !== pathKey(expectedPath) ||
              !before ||
              !sameFileSnapshot(before, await stat(currentPath, { bigint: true }))
            ) {
              throw new Error("Verified target file changed.");
            }
          } catch (error) {
            return refusal("input-changed", path, detail(error));
          }
        }
      }

      const required =
        2n *
        (BigInt(profile.executable.sizeBytes) +
          BigInt(profile.asar.sizeBytes) +
          BigInt(profile.looseWorker.sizeBytes));
      try {
        const available = await (options.freeBytes ?? freeBytes)(gameRoot);
        if (available < required) {
          return {
            ...refusal(
              "insufficient-space",
              gameRoot,
              "Insufficient space for staging and backups.",
            ),
            requiredBytes: required.toString(),
            availableBytes: available.toString(),
          };
        }
      } catch (error) {
        return refusal("space-probe-failed", gameRoot, detail(error));
      }

      const stale = await recheckVerifiedFiles();
      if (stale) return stale;
      const checked = await checkPaths();
      if ("status" in checked) return checked;
      let path = gameRoot;
      try {
        const parents = new Map<string, string>();
        for (const key of ["executable", "asar", "worker"] as const) {
          const entry = checked[key];
          if (pathKey(first[key].file) !== pathKey(entry.file)) {
            return refusal("input-changed", entry.file, "Target file path changed.");
          }
          path = entry.file;
          await (await open(path, "r+")).close();
          for (const parent of entry.parents) parents.set(pathKey(parent), parent);
        }
        for (const parent of parents.values()) {
          path = join(parent, options.probeName?.() ?? `.geomodkit-${randomUUID()}`);
          const probe = await open(path, "wx");
          let probeIdentity: BigIntStats | undefined;
          try {
            probeIdentity = await probe.stat({ bigint: true });
          } finally {
            try {
              await probe.close();
            } finally {
              await unlinkOwnedFile(path, probeIdentity);
            }
          }
        }
      } catch (error) {
        return refusal("target-not-writable", path, detail(error));
      }

      const finalState = await query(checked.executable.file);
      if (finalState) return finalState;
      const changed = (await recheckInputs()) ?? (await recheckVerifiedFiles());
      if (changed) return changed;
      return useTarget({
        ...canonical,
        executable: checked.executable.file,
        asar: checked.asar.file,
        worker: checked.worker.file,
        preflight,
      });
    },
    options.lockDirectory,
  );
}
