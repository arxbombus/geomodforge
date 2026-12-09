import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  installerCommand,
  installerFlag,
  installerTargetClass,
  releaseImageFilename,
  specimenRootEnvironment,
} from "@geomodforge/contracts";
import { type observeComposition, sequenceRelease } from "../release/sequencer.ts";
import { inventory, sha256 } from "./inventory.ts";
import {
  bundleName,
  fixedPath,
  fixtureRoot,
  manifestName,
  masterName,
  rejectBackup,
  vendorLayout,
} from "./paths.ts";

const repo = resolve(import.meta.dirname, "../..");
const run = promisify(execFile);
type observeTrialComposition = (
  artifacts: Parameters<observeComposition>[0] & {
    workspace: string;
    runScript: (script: string, args: readonly string[]) => Promise<void>;
  },
) => Promise<void>;

export const teardownStatus = {
  pending: "pending",
  failed: "failed",
  verified: "verified",
} as const;
type stepStatus = (typeof teardownStatus)[keyof typeof teardownStatus];
export type trialTeardown = { restore: stepStatus; integrity: stepStatus; deletion: stepStatus };

export async function withInstalledSpecimen(
  args: readonly string[],
  use: (specimen: {
    bundle: string;
    profile: string;
    scratch: string;
    signal: AbortSignal;
  }) => Promise<void>,
  observe?: observeTrialComposition,
  reportTeardown?: (result: trialTeardown) => void,
) {
  const [rawSteam, rawParent, pin, ...extra] = args;
  if (!rawSteam || !rawParent || !pin || !/^[a-f0-9]{64}$/.test(pin) || extra.length)
    throw new Error(
      "Supply a canonical Steam library, scratch parent and approved baseline SHA-256.",
    );
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("The trial requires Apple Silicon macOS.");
  rejectBackup(rawSteam, "vendor");
  rejectBackup(rawParent, "fixtures");
  const steam = resolve(rawSteam);
  const parent = resolve(rawParent);
  if (rawSteam !== steam || rawParent !== parent)
    throw new Error("Supply canonical absolute paths.");
  await fixedPath(steam, "vendor", true);
  await fixedPath(parent, "fixtures", true);
  await fixtureRoot(parent, [
    steam,
    join(homedir(), "Library", "Application Support"),
    "/Applications",
  ]);
  const vendor = await vendorLayout(steam);
  const scratch = await mkdtemp(join(parent, "geomodforge-installer-trial-"));
  const teardown: trialTeardown = {
    restore: teardownStatus.pending,
    integrity: teardownStatus.pending,
    deletion: teardownStatus.pending,
  };
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  async function modeTree(path: string, writable: boolean) {
    rejectBackup(path, "trial");
    const info = await lstat(path);
    if (info.isSymbolicLink()) return;
    if (!info.isFile() && !info.isDirectory()) throw new Error("Unexpected fixture file type.");
    if (writable) await chmod(path, (info.mode & 0o7777) | 0o200);
    if (info.isDirectory()) {
      for (const child of await readdir(path)) await modeTree(join(path, child), writable);
    }
    if (!writable) await chmod(path, info.mode & 0o7555);
  }

  let failure: unknown;
  try {
    const fixtures = join(scratch, "fixtures");
    const out = join(scratch, "out");
    await mkdir(fixtures);
    await mkdir(out);
    await fixtureRoot(fixtures, [steam]);
    await fixtureRoot(out, [steam]);
    let cleanupStarted = false;
    const invoke = (program: string, args: string[]) =>
      run(program, args, {
        cwd: repo,
        env: { ...process.env, [specimenRootEnvironment]: fixtures },
        signal: cleanupStarted ? undefined : controller.signal,
        maxBuffer: 16 * 1024 * 1024,
      });
    const node = (args: string[]) => invoke(process.execPath, args);
    const qualification = join(import.meta.dirname, "select-specimen.ts");
    const base = await node([qualification, "record-baseline", "--steamapps-root", steam]);
    if (sha256(base.stdout) !== pin) throw new Error("Baseline differs from the approved pin.");
    const baseline = join(out, "baseline.json");
    await writeFile(baseline, base.stdout, { flag: "wx" });
    const master = join(fixtures, masterName);
    const runId = "run-001";
    const trial = join(fixtures, runId);
    await mkdir(join(master, "game"), { recursive: true });
    await mkdir(join(master, "manifest"));
    await invoke("/usr/bin/ditto", [vendor.bundle, join(master, "game", bundleName)]);
    await invoke("/usr/bin/ditto", [vendor.manifestPath, join(master, "manifest", manifestName)]);
    await modeTree(master, false);
    await invoke("/usr/bin/ditto", [master, trial]);
    await modeTree(trial, true);
    const profile = join(trial, "profile");
    await mkdir(profile);
    const selection = await node([
      qualification,
      "select",
      "--steamapps-root",
      steam,
      "--fixtures-root",
      fixtures,
      "--run-id",
      runId,
      "--baseline-file",
      baseline,
      "--baseline-sha256",
      pin,
    ]);
    const selected = join(out, "selection.json");
    await writeFile(selected, selection.stdout, { flag: "wx" });
    const imageDirectory = join(out, "image");
    const runScript = async (script: string, args: readonly string[]) => {
      await node([script, ...args]);
    };
    await sequenceRelease(fixtures, selected, imageDirectory, runScript, async (artifacts) => {
      await observe?.({ ...artifacts, workspace: out, runScript });
    });
    const image = join(imageDirectory, releaseImageFilename);
    const bundle = join(trial, "game", bundleName);
    const manifestPath = join(trial, "manifest", manifestName);
    const bin = join(repo, "packages/cli/dist/geomodforge.js");
    const command = (
      name: (typeof installerCommand)[keyof typeof installerCommand],
      ...extra: string[]
    ) =>
      node([
        bin,
        name,
        `--${installerFlag.bundle}`,
        bundle,
        `--${installerFlag.manifest}`,
        manifestPath,
        ...extra,
      ]);
    async function expectStatus(expected: string) {
      const output = JSON.parse((await command(installerCommand.status)).stdout);
      if (output.value?.classification !== expected)
        throw new Error(`Expected status ${expected}.`);
    }
    const signature = () => invoke("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
    const masterLayout = {
      bundle: join(master, "game", bundleName),
      manifestPath: join(master, "manifest", manifestName),
    };
    const masterBefore = await inventory(masterLayout, "pristine");
    const vendorBefore = await inventory(vendor, "vendor");
    const before = await inventory({ bundle, manifestPath }, "trial", new Set(), "exact");
    if ((await readdir(profile)).length) throw new Error("Trial profile is occupied.");
    await signature();
    await expectStatus(installerTargetClass.pristine);
    async function restore() {
      cleanupStarted = true;
      teardown.restore = teardownStatus.failed;
      await command(installerCommand.restore);
      teardown.restore = teardownStatus.verified;
      teardown.integrity = teardownStatus.failed;
      await signature();
      await expectStatus(installerTargetClass.pristine);
      const after = await inventory({ bundle, manifestPath }, "trial", new Set(), "exact");
      if (!isDeepStrictEqual(before.entries, after.entries))
        throw new Error("The bundle or manifest changed across restore.");
      await masterBefore.verify();
      const vendorAfter = await inventory(vendor, "vendor");
      if (!isDeepStrictEqual(vendorBefore.entries, vendorAfter.entries))
        throw new Error("The vendor bundle or pinned manifest fields changed across the trial.");
      teardown.integrity = teardownStatus.verified;
    }
    await command(installerCommand.install, `--${installerFlag.image}`, image);
    let launchFailure: unknown;
    try {
      await signature();
      await expectStatus(installerTargetClass.installed);
      await use({ bundle, profile, scratch, signal: controller.signal });
    } catch (error) {
      launchFailure = error;
      throw error;
    } finally {
      try {
        await restore();
      } catch (error) {
        // biome-ignore lint/correctness/noUnsafeFinally: Preserve both failures.
        throw launchFailure
          ? new SuppressedError(error, launchFailure, "Trial restore failed.")
          : error;
      }
    }
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      teardown.deletion = teardownStatus.failed;
      await fixedPath(scratch, "trial", true);
      await modeTree(scratch, true);
      await rm(scratch, { recursive: true });
      const remains = await lstat(scratch).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (remains)
        // biome-ignore lint/correctness/noUnsafeFinally: Caught and combined below.
        throw new Error("Trial cleanup was incomplete.");
      teardown.deletion = teardownStatus.verified;
    } catch (cleanup) {
      // biome-ignore lint/correctness/noUnsafeFinally: Keep the trial failure alongside cleanup evidence.
      throw failure ? new SuppressedError(cleanup, failure, "Trial cleanup failed.") : cleanup;
    } finally {
      reportTeardown?.(teardown);
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
  }
}

if (import.meta.main) {
  await withInstalledSpecimen(process.argv.slice(2), async ({ profile }) => {
    if ((await readdir(profile)).length) throw new Error("Trial profile changed.");
  });
}
