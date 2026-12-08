import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  installerCommand,
  installerFlag,
  installerTargetClass,
  releaseImageFilename,
  specimenRootEnvironment,
} from "@geomodforge/contracts";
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
const [rawSteam, rawParent, pin, ...extra] = process.argv.slice(2);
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
if (rawSteam !== steam || rawParent !== parent) throw new Error("Supply canonical absolute paths.");
await fixedPath(steam, "vendor", true);
await fixedPath(parent, "fixtures", true);
function inside(path: string, directory: string) {
  const key = (value: string) => value.normalize("NFC").toLowerCase();
  return key(path) === key(directory) || key(path).startsWith(key(directory) + sep);
}
const protectedPaths = [
  repo,
  steam,
  join(homedir(), "Library", "Application Support"),
  join(homedir(), "Applications"),
  "/Applications",
];
for (const path of protectedPaths) {
  const canonical = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return path;
  });
  if (inside(parent, path) || inside(parent, canonical))
    throw new Error("Scratch parent is in a protected location.");
}
const vendor = await vendorLayout(steam);
const scratch = await mkdtemp(join(parent, "geomodforge-installer-trial-"));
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
  const invoke = (program: string, args: string[]) =>
    run(program, args, {
      cwd: repo,
      env: { ...process.env, [specimenRootEnvironment]: fixtures },
      signal: controller.signal,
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
  await node([
    join(repo, "scripts/release/index.ts"),
    "--fixtures-root",
    fixtures,
    "--selection-file",
    selected,
    "--out-dir",
    imageDirectory,
  ]);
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
    if (output.value?.classification !== expected) throw new Error(`Expected status ${expected}.`);
  }
  const signature = () => invoke("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
  const before = await inventory({ bundle, manifestPath }, "trial", new Set(), "exact");
  if ((await readdir(profile)).length) throw new Error("Trial profile is occupied.");
  await signature();
  await expectStatus(installerTargetClass.pristine);
  await command(installerCommand.install, `--${installerFlag.image}`, image);
  await signature();
  await rm(image);
  await expectStatus(installerTargetClass.installed);
  await command(installerCommand.restore);
  await signature();
  await expectStatus(installerTargetClass.pristine);
  const after = await inventory({ bundle, manifestPath }, "trial", new Set(), "exact");
  if (!isDeepStrictEqual(before.entries, after.entries) || (await readdir(profile)).length)
    throw new Error("The bundle, manifest or isolated profile changed across restore.");
} catch (error) {
  failure = error;
  throw error;
} finally {
  try {
    await fixedPath(scratch, "trial", true);
    await modeTree(scratch, true);
    await rm(scratch, { recursive: true });
    const remains = await lstat(scratch).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (remains)
      // biome-ignore lint/correctness/noUnsafeFinally: Caught and combined below.
      throw new Error("Trial cleanup was incomplete.");
  } catch (cleanup) {
    // biome-ignore lint/correctness/noUnsafeFinally: Keep the trial failure alongside cleanup evidence.
    throw failure ? new SuppressedError(cleanup, failure, "Trial cleanup failed.") : cleanup;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
