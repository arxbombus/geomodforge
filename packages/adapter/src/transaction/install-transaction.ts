import { randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdtemp,
  open,
  rmdir,
  stat,
  statfs,
  unlink,
} from "node:fs/promises";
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
  OwnedFileChanged,
  pathKey,
  realpath,
  refusal,
  unlinkOwnedFile,
  verifyOwnedFile,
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

export type lockedContext = inputs & {
  profile: releaseProfile;
  rootSnapshot: BigIntStats;
  manifestSnapshot: BigIntStats | undefined;
  manifestResolutionFailure?: { path: string; cause: unknown };
  requestedPaths: inputs;
  inspectGameState: NonNullable<options["gameState"]>;
  freeBytes: NonNullable<options["freeBytes"]>;
};
type recoveryRoute<T> = {
  beforeLock: (context: lockedContext) => Promise<boolean | ReturnType<typeof refusal>>;
  underLock: (context: lockedContext) => Promise<T | undefined>;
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

function unresolvedInput(path: string, error: unknown) {
  const code = errorCode(error);
  return refusal(
    code === "ENOENT" || code === "ENOTDIR" ? "missing-input" : "unreadable-input",
    path,
    detail(error),
  );
}

export async function withInstallTarget<T, R = never>(
  inputs: inputs,
  useTarget: (
    target: checkedTarget,
    inspectGameState: NonNullable<options["gameState"]>,
  ) => Promise<T>,
  options: options = {},
  recovery?: recoveryRoute<R>,
) {
  const platform = selectInstallPlatform();
  if (!platform) {
    return refusal("unsupported-platform", inputs.gameRoot, "The installer requires Windows.");
  }
  const profile = options.profile ?? supportedRelease;
  const inputPath = resolve(inputs.gameRoot);
  let gameRoot: string;
  let identity: BigIntStats;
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
  } catch (error) {
    return unresolvedInput(inputPath, error);
  }
  const requestedManifest = resolve(inputs.manifestPath);
  let manifestPath = requestedManifest;
  let manifestIdentity: BigIntStats | undefined;
  let manifestResolutionFailure: lockedContext["manifestResolutionFailure"];
  try {
    manifestPath = await realpath(requestedManifest);
    manifestIdentity = await stat(manifestPath, { bigint: true });
  } catch (cause) {
    if (!recovery) return unresolvedInput(requestedManifest, cause);
    manifestResolutionFailure = { path: requestedManifest, cause };
  }
  const canonical = { gameRoot, manifestPath };
  const query = options.gameState ?? platform.inspectGameState;
  const context = {
    ...canonical,
    profile,
    rootSnapshot: identity,
    manifestSnapshot: manifestIdentity,
    ...(manifestResolutionFailure ? { manifestResolutionFailure } : {}),
    requestedPaths: {
      gameRoot: resolve(inputs.gameRoot),
      manifestPath: resolve(inputs.manifestPath),
    },
    inspectGameState: query,
    freeBytes: options.freeBytes ?? freeBytes,
  };
  const hasEvidence = await recovery?.beforeLock(context);
  if (typeof hasEvidence === "object") return hasEvidence;
  if (!manifestIdentity)
    return unresolvedInput(requestedManifest, manifestResolutionFailure?.cause);
  const initialManifest = manifestIdentity;
  if (!hasEvidence) {
    const eligibility = await classifyWithProfile(canonical, profile);
    if (eligibility.status === "refused") return eligibility;
  }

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
        entry.dev !== initialManifest.dev ||
        entry.ino !== initialManifest.ino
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

  return withInstallerLock(
    gameRoot,
    async () => {
      const reconciled = await recovery?.underLock(context);
      if (reconciled !== undefined) return reconciled;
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
  openVerifiedStageFile: (
    name: string,
  ) => Promise<{ handle: FileHandle; identity: BigIntStats; markConsumed: () => void }>;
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
      ...(this.failures.length ? { failures: this.failures } : {}),
    };
  }
}

export type fileDiagnostic = {
  operation: string;
  path: string;
  cause: unknown;
  reason?: "input-changed" | "stage-failed";
};

function cleanupDiagnostic(operation: string, path: string, cause: unknown): fileDiagnostic {
  if (cause instanceof StageDirectoryError) {
    return {
      operation: cause.operation,
      path: cause.path,
      cause: cause.cause,
      reason: cause.reason,
    };
  }
  return {
    operation,
    path,
    cause,
    ...(cause instanceof OwnedFileChanged || isRequiredPathDrift(cause)
      ? { reason: "input-changed" as const }
      : {}),
  };
}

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
  target: Pick<checkedTarget, "gameRoot" | "rootSnapshot">,
  useStage: (stage: stageDirectory, retain: () => void) => Promise<T>,
  kind: "stage" | "transaction" | "recovery" = "stage",
) {
  let path = target.gameRoot;
  let operation = "create stage directory";
  let identity: BigIntStats | undefined;
  type OwnedFile = { path: string; handle: FileHandle; identity?: BigIntStats };
  const files = new Set<OwnedFile>();
  let retained = false;
  const pending: Promise<unknown>[] = [];
  const cleanupErrors: fileDiagnostic[] = [];
  let outcome:
    | T
    | (ReturnType<typeof refusal<"stage-failed" | "input-changed">> & {
        operation: string;
        cause: unknown;
        failures?: fileDiagnostic[];
      });

  async function checkRoot() {
    const root = await lstat(target.gameRoot, { bigint: true });
    if (
      !root.isDirectory() ||
      root.dev !== target.rootSnapshot.dev ||
      root.ino !== target.rootSnapshot.ino ||
      pathKey(await realpath(target.gameRoot)) !== pathKey(target.gameRoot)
    ) {
      throw new StageDirectoryError(target.gameRoot, "Game root identity changed.", true);
    }
  }

  async function checkDirectory() {
    let candidate = target.gameRoot;
    try {
      await checkRoot();
      candidate = path;
      const current = await lstat(path, { bigint: true });
      if (
        !current.isDirectory() ||
        pathKey(dirname(path)) !== pathKey(target.gameRoot) ||
        pathKey(await realpath(path)) !== pathKey(path) ||
        current.dev !== target.rootSnapshot.dev ||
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
      (failures ?? cleanupErrors).push(
        kind === "recovery"
          ? cleanupDiagnostic(operation, file.path, cause)
          : { operation, path: file.path, cause },
      );
    }
    try {
      await file.handle.close();
    } catch (error) {
      report("close", error);
    }
    let operation = "unlink";
    try {
      if (requireDirectory) await checkDirectory();
      if (kind === "recovery") {
        operation = "verify owned file";
        await verifyOwnedFile(file.path, file.identity);
        operation = "unlink";
        await unlink(file.path);
      } else {
        await unlinkOwnedFile(file.path, file.identity);
      }
    } catch (error) {
      report(operation, error);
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
        return {
          handle,
          identity: entry.identity,
          markConsumed: () => {
            files.delete(entry);
          },
        };
      } catch (error) {
        if (!retained && kind !== "recovery") {
          await removeFile(entry, false);
          throw new StageFileError(artifact, error);
        }
        // Without directory-relative open, a redirect can briefly receive a zero-byte
        // file. Keep the handle from the writer and remove the file by its identity.
        const failures: fileDiagnostic[] = [];
        await removeFile(entry, true, failures);
        if (error instanceof StageDirectoryError) {
          error.failures.push(...failures);
          throw error;
        }
        const pathChanged =
          (kind === "recovery" || entry.identity !== undefined) && isRequiredPathDrift(error);
        throw new StageFileError(
          artifact,
          error,
          operation,
          failures,
          identityChanged || pathChanged ? "input-changed" : "stage-failed",
        );
      }
    } catch (error) {
      if (error instanceof StageDirectoryError || error instanceof StageFileError) throw error;
      throw new StageFileError(
        artifact,
        error,
        operation,
        [],
        kind === "recovery" && isRequiredPathDrift(error) ? "input-changed" : "stage-failed",
      );
    }
  }

  function openVerifiedStageFile(name: string) {
    const request = createFile(name);
    pending.push(request);
    return request;
  }

  try {
    if (kind === "recovery") {
      operation = "verify recovery scratch parent";
      await checkRoot();
      operation = "create stage directory";
    }
    path = await mkdtemp(
      join(target.gameRoot, `.geomodkit-${kind === "recovery" ? "stage" : kind}-`),
    );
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
              error instanceof StageFileError
                ? error.reason
                : kind === "recovery" && isRequiredPathDrift(error)
                  ? "input-changed"
                  : "stage-failed",
              error instanceof StageFileError ? error.path : path,
              detail(error),
            ),
            operation: error instanceof StageFileError ? error.operation : operation,
            cause: error instanceof StageFileError ? error.cause : error,
            ...(error instanceof StageFileError ? { failures: error.failures } : {}),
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
      cleanupErrors.push(
        kind === "recovery"
          ? cleanupDiagnostic("rmdir", path, error)
          : { operation: "rmdir", path, cause: error },
      );
    }
  }
  if (cleanupErrors.length) {
    return {
      ...refusal(
        "stage-cleanup-failed",
        path,
        cleanupErrors
          .map(({ operation, path, cause }) => `${operation} ${path}: ${detail(cause)}`)
          .join("\n"),
      ),
      operation: "clean stage directory",
      outcome,
      cleanupFailures: cleanupErrors,
    };
  }
  return outcome;
}
