import { randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { type FileHandle, lstat, mkdtemp, open, rmdir, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { selectInstallPlatform } from "../platform/install-platform.ts";
import {
  classifyWithProfile,
  type PreflightResult,
  sameFileSnapshot,
} from "../release/read-only-preflight.ts";
import { type releaseProfile, supportedRelease } from "../release/release-profile.ts";
import {
  detail,
  errorCode,
  pathKey,
  realpath,
  refusal,
  unlinkOwnedFile,
  withInstallerLock,
} from "./installer-lock.ts";

export type inputs = { gameRoot: string; manifestPath: string };
export type options = {
  profile?: releaseProfile;
  lockDirectory?: string;
  gameState?: NonNullable<ReturnType<typeof selectInstallPlatform>>["inspectGameState"];
  freeBytes?: (path: string) => Promise<bigint>;
  probeName?: () => string;
};
export type checkedTarget = inputs & {
  profile: releaseProfile;
  rootSnapshot: BigIntStats;
  executableSnapshot: BigIntStats;
  asarSnapshot: BigIntStats;
  workerSnapshot: BigIntStats;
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
  useTarget: (
    target: checkedTarget,
    inspectGameState: NonNullable<options["gameState"]>,
  ) => Promise<T>,
  options: options = {},
) {
  const platform = selectInstallPlatform();
  if (!platform) {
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

  const query = options.gameState ?? platform.inspectGameState;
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
      const asarSnapshot = snapshots.get(join(gameRoot, profile.asar.path));
      const workerSnapshot = snapshots.get(join(gameRoot, profile.looseWorker.path));
      const executableSnapshot = snapshots.get(join(gameRoot, profile.executable.path));
      if (!asarSnapshot || !workerSnapshot || !executableSnapshot) {
        return refusal("input-changed", gameRoot, "Locked snapshots are unavailable.");
      }
      return useTarget(
        {
          profile,
          rootSnapshot: identity,
          executableSnapshot,
          asarSnapshot,
          workerSnapshot,
          ...canonical,
          executable: checked.executable.file,
          asar: checked.asar.file,
          worker: checked.worker.file,
          preflight,
        },
        query,
      );
    },
    options.lockDirectory,
  );
}

export type stageDirectory = {
  path: string;
  openStageFile: (name: string) => Promise<FileHandle>;
  openVerifiedStageFile: (name: string) => Promise<{ handle: FileHandle; identity: BigIntStats }>;
  verifyDirectory: () => Promise<void>;
};

export function isRequiredPathDrift(error: unknown) {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP";
}

export class StageDirectoryError extends Error {
  readonly path: string;
  readonly reason: "input-changed" | "stage-failed";
  readonly operation = "verify stage directory";
  readonly failures: fileDiagnostic[] = [];

  constructor(path: string, cause: unknown, changed = false) {
    super(detail(cause), { cause });
    this.path = path;
    this.reason = changed || isRequiredPathDrift(cause) ? "input-changed" : "stage-failed";
  }

  toRefusal() {
    return {
      ...refusal(this.reason, this.path, this.message),
      operation: this.operation,
      cause: this.cause,
    };
  }
}

export type fileDiagnostic = { operation: string; path: string; cause: unknown };

export class StageFileError extends Error {
  readonly path: string;
  readonly operation: string;
  readonly failures: fileDiagnostic[];
  readonly reason: "input-changed" | "stage-failed";

  constructor(
    path: string,
    cause: unknown,
    operation = "create stage file",
    failures: fileDiagnostic[] = [],
    reason: "input-changed" | "stage-failed" = "stage-failed",
  ) {
    super(detail(cause), { cause });
    this.path = path;
    this.operation = operation;
    this.failures = failures;
    this.reason = reason;
  }
}

export async function withStageDirectory<T>(
  target: checkedTarget,
  useStage: (stage: stageDirectory, retain: () => void) => Promise<T>,
  kind: "stage" | "transaction" = "stage",
) {
  let path = target.gameRoot;
  let operation = "create stage directory";
  let identity: BigIntStats | undefined;
  type OwnedFile = { path: string; handle: FileHandle; identity?: BigIntStats };
  const files = new Set<OwnedFile>();
  let retained = false;
  const pending: Promise<unknown>[] = [];
  const cleanupErrors: string[] = [];
  let outcome:
    | T
    | (ReturnType<typeof refusal<"stage-failed" | "input-changed">> & { operation: string });

  async function checkDirectory() {
    let candidate = target.gameRoot;
    try {
      const root = await lstat(target.gameRoot, { bigint: true });
      if (
        !root.isDirectory() ||
        root.dev !== target.rootSnapshot.dev ||
        root.ino !== target.rootSnapshot.ino ||
        pathKey(await realpath(target.gameRoot)) !== pathKey(target.gameRoot)
      ) {
        throw new StageDirectoryError(candidate, "Game root identity changed.", true);
      }
      candidate = path;
      const current = await lstat(path, { bigint: true });
      if (
        !current.isDirectory() ||
        pathKey(dirname(path)) !== pathKey(target.gameRoot) ||
        pathKey(await realpath(path)) !== pathKey(path) ||
        current.dev !== target.asarSnapshot.dev ||
        (identity && (current.dev !== identity.dev || current.ino !== identity.ino))
      ) {
        throw new StageDirectoryError(
          candidate,
          "Stage directory is redirected or its identity changed.",
          true,
        );
      }
      return current;
    } catch (error) {
      if (error instanceof StageDirectoryError) throw error;
      throw new StageDirectoryError(candidate, error);
    }
  }

  async function removeFile(
    file: OwnedFile,
    requireDirectory: boolean,
    failures?: fileDiagnostic[],
  ) {
    function report(operation: string, cause: unknown) {
      if (failures) failures.push({ operation, path: file.path, cause });
      else cleanupErrors.push(`${operation} ${file.path}: ${detail(cause)}`);
    }
    try {
      await file.handle.close();
    } catch (error) {
      report("close", error);
    }
    try {
      if (requireDirectory) await checkDirectory();
      await unlinkOwnedFile(file.path, file.identity);
    } catch (error) {
      report("unlink", error);
    }
  }

  async function createFile(name: string) {
    if (basename(name) !== name || !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) {
      throw new StageFileError(path, new Error("Expected a stage file basename."));
    }
    const artifact = join(path, name);
    let operation = "create stage file";
    try {
      await checkDirectory();
      const handle = await open(artifact, "wx");
      const entry: OwnedFile = { path: artifact, handle };
      let identityChanged = false;
      try {
        operation = "inspect created file";
        entry.identity = await handle.stat({ bigint: true });
        await checkDirectory();
        const resolved = await realpath(artifact);
        const current = await lstat(artifact, { bigint: true });
        if (
          pathKey(resolved) !== pathKey(artifact) ||
          !current.isFile() ||
          current.dev !== entry.identity.dev ||
          current.ino !== entry.identity.ino
        ) {
          identityChanged = true;
          throw new Error("Stage file is redirected or its identity changed.");
        }
        await checkDirectory();
        files.add(entry);
        return { handle, identity: entry.identity };
      } catch (error) {
        // Without directory-relative open, a redirect can briefly receive a zero-byte
        // file. Keep the handle from the writer and remove the file by its identity.
        if (retained) {
          const failures: fileDiagnostic[] = [];
          await removeFile(entry, true, failures);
          if (error instanceof StageDirectoryError) {
            error.failures.push(...failures);
            throw error;
          }
          const pathChanged = entry.identity !== undefined && isRequiredPathDrift(error);
          throw new StageFileError(
            artifact,
            error,
            operation,
            failures,
            identityChanged || pathChanged ? "input-changed" : "stage-failed",
          );
        }
        await removeFile(entry, false);
        throw error;
      }
    } catch (error) {
      if (error instanceof StageDirectoryError || error instanceof StageFileError) throw error;
      throw new StageFileError(artifact, error);
    }
  }

  function openVerifiedStageFile(name: string) {
    const request = createFile(name);
    pending.push(request);
    return request;
  }

  try {
    path = await mkdtemp(join(target.gameRoot, `.geomodkit-${kind}-`));
    operation = "verify stage directory";
    identity = await checkDirectory();
    operation = "use stage directory";
    outcome = await useStage(
      {
        path,
        openVerifiedStageFile,
        async openStageFile(name) {
          return (await openVerifiedStageFile(name)).handle;
        },
        async verifyDirectory() {
          await checkDirectory();
        },
      },
      () => {
        retained = true;
      },
    );
  } catch (error) {
    outcome =
      error instanceof StageDirectoryError
        ? error.toRefusal()
        : {
            ...refusal(
              "stage-failed",
              error instanceof StageFileError ? error.path : path,
              detail(error),
            ),
            operation: error instanceof StageFileError ? "create stage file" : operation,
            cause: error instanceof StageFileError ? error.cause : error,
          };
  }
  // Promise.all may reject while another exclusive create is still in flight.
  await Promise.allSettled(pending);
  if (retained) return outcome;
  for (const file of files) await removeFile(file, true);
  if (identity) {
    try {
      await checkDirectory();
      await rmdir(path);
    } catch (error) {
      cleanupErrors.push(`rmdir ${path}: ${detail(error)}`);
    }
  }
  if (cleanupErrors.length) {
    return {
      ...refusal("stage-cleanup-failed", path, cleanupErrors.join("\n")),
      operation: "clean stage directory",
      outcome,
    };
  }
  return outcome;
}
