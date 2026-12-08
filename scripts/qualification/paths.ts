import { lstat, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import {
  isBackupComponent,
  macBundleName,
  macManifestName,
  transactionPrefix,
} from "@geomodforge/contracts";

export type role = "command" | "baseline" | "vendor" | "fixtures" | "pristine" | "trial";

export class Refusal extends Error {
  readonly code: string;
  readonly role: role;

  constructor(code: string, role: role) {
    super(code);
    this.code = code;
    this.role = role;
  }
}

export function formatRefusal(error: unknown) {
  return error instanceof Refusal ? `${error.code} ${error.role}` : "unreadable-input command";
}

export const bundleName = macBundleName;
export const manifestName = macManifestName;
export const masterName = "master-27160664";

export function rejectBackup(path: string, role: role) {
  if (path.split(sep).some(isBackupComponent)) {
    throw new Refusal("backup-path", role);
  }
}

export async function fixedPath(path: string, role: role, directory: boolean) {
  rejectBackup(path, role);
  const info = await lstat(path, { bigint: true });
  if ((directory ? !info.isDirectory() : !info.isFile()) || (await realpath(path)) !== path) {
    throw new Refusal("redirected-input", role);
  }
  return info;
}

async function canonicalCandidate(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(await canonicalCandidate(parent), path.slice(parent.length));
  }
}

function overlaps(left: string, right: string) {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  return (
    a === b ||
    a.startsWith(b.endsWith(sep) ? b : b + sep) ||
    b.startsWith(a.endsWith(sep) ? a : a + sep)
  );
}

export async function fixtureRoot(input: string, libraries: readonly string[]) {
  rejectBackup(input, "fixtures");
  const root = resolve(input);
  await fixedPath(root, "fixtures", true);
  const support = join(homedir(), "Library", "Application Support");
  const protectedPaths = [
    resolve(import.meta.dirname, "../.."),
    join(support, "Steam"),
    join(support, "Geoplanetical"),
    join(homedir(), "Applications"),
    ...libraries.map((path) => resolve(path)),
  ];
  for (const path of protectedPaths) {
    rejectBackup(path, "fixtures");
    if (overlaps(root, path) || overlaps(root, await canonicalCandidate(path))) {
      throw new Refusal("protected-overlap", "fixtures");
    }
  }
  return root;
}

export function checkMode(mode: bigint, role: role) {
  if (
    (role === "pristine" && (mode & 0o222n) !== 0n) ||
    (role === "trial" && (mode & 0o200n) === 0n)
  ) {
    throw new Refusal("invalid-mode", role);
  }
}

export async function fixtureLayout(root: string, role: "pristine" | "trial") {
  async function container(path: string, children: string[]) {
    checkMode((await fixedPath(path, role, true)).mode, role);
    if (JSON.stringify((await readdir(path)).sort()) !== JSON.stringify(children.sort())) {
      throw new Refusal("unexpected-layout", role);
    }
  }

  const gameRoot = join(root, "game");
  const manifestDir = join(root, "manifest");
  const profileDir = join(root, "profile");
  await container(
    root,
    role === "pristine" ? ["game", "manifest"] : ["game", "manifest", "profile"],
  );
  await container(gameRoot, [bundleName]);
  await container(manifestDir, [manifestName]);
  if (role === "trial") await container(profileDir, []);
  const bundle = join(gameRoot, bundleName);
  const manifestPath = join(manifestDir, manifestName);
  await fixedPath(bundle, role, true);
  await fixedPath(manifestPath, role, false);
  return { gameRoot, bundle, manifestPath, profileDir };
}

export async function vendorLayout(input: string) {
  rejectBackup(input, "vendor");
  const root = resolve(input);
  const common = join(root, "common");
  const gameRoot = join(common, "Geoplanetical");
  const bundle = join(gameRoot, bundleName);
  const manifestPath = join(root, manifestName);
  for (const dir of [root, common, gameRoot, bundle]) await fixedPath(dir, "vendor", true);
  await fixedPath(manifestPath, "vendor", false);
  if ((await readdir(gameRoot)).some((name) => name.startsWith(transactionPrefix))) {
    throw new Refusal("unexpected-layout", "vendor");
  }
  return { gameRoot, bundle, manifestPath };
}
