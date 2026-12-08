import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { macBuild, specimenRootEnvironment } from "@geomodforge/contracts";
import { canonicalPath, snapshot } from "./snapshot.js";

const specimen = {
  game: "game",
  manifest: "manifest",
} as const;

export async function specimenLayout(
  bundle: string,
  manifest: string,
  bundleName: string,
  manifestName: string,
) {
  const configured = process.env[specimenRootEnvironment];
  if (!configured) return false;
  const root = await canonicalPath(configured);
  const run = dirname(dirname(bundle));
  if (dirname(run) !== root || !/^run-(?!000$)\d{3}$/.test(basename(run))) return false;
  if (
    bundle !== join(run, specimen.game, bundleName) ||
    manifest !== join(run, specimen.manifest, manifestName)
  )
    return false;
  const info = await snapshot(run, true);
  return (info.mode & 0o200n) !== 0n;
}

function overlaps(first: string, second: string) {
  const clean = (path: string) => path.normalize("NFC").toLowerCase();
  const a = clean(first);
  const b = clean(second);
  return a === b || a.startsWith(b + sep) || b.startsWith(a + sep) || a === sep || b === sep;
}

async function canonicalCandidate(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) throw error;
    return join(await canonicalCandidate(dirname(path)), basename(path));
  }
}

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

async function checkout() {
  let path = import.meta.dirname;
  while (dirname(path) !== path) {
    if (await exists(join(path, ".git"))) return path;
    path = dirname(path);
  }
}

export async function authorizeSpecimen(
  bundle: string,
  manifest: string,
  bundleName: string,
  manifestName: string,
  roles: readonly string[],
) {
  if (!(await specimenLayout(bundle, manifest, bundleName, manifestName))) return false;
  const root = dirname(dirname(dirname(bundle)));
  const home = homedir();
  const protectedPaths = [
    join(home, "Library", "Application Support"),
    join(home, "Applications"),
    "/Applications",
  ];
  const repository = await checkout();
  if (repository) protectedPaths.push(repository);
  for (const path of protectedPaths) {
    if (overlaps(root, path) || overlaps(root, await canonicalCandidate(path))) return false;
  }
  if (root.split(sep).some((component) => component.toLowerCase() === "steamapps")) return false;
  const master = join(root, `master-${macBuild.store.buildId}`);
  if (await exists(master)) {
    const masterPath = await canonicalPath(master);
    if (overlaps(masterPath, dirname(dirname(bundle)))) return false;
  }
  const seen = new Set<string>();
  const rootDevice = (await snapshot(dirname(bundle), true)).dev;
  for (const path of [manifest, ...roles.map((role) => join(bundle, role))]) {
    const info = await snapshot(path);
    const identity = `${info.dev}:${info.ino}`;
    if (info.nlink !== 1n || info.dev !== rootDevice || seen.has(identity)) return false;
    seen.add(identity);
  }
  return true;
}
