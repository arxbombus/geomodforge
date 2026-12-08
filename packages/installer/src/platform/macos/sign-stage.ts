import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdtemp,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import {
  isBackupComponent,
  macBundleName,
  macHeader,
  macRolePaths,
  pristineRole,
} from "@geomodforge/contracts";
import type { observedRole, stagedFile } from "../../model/observation.js";
import { checkCodeSignature } from "./code-signature.js";

const run = promisify(execFile);

async function inventory(root: string, excluded: Set<string>) {
  const entries = new Map<string, string>();
  async function visit(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      const key = relative(root, child);
      if (excluded.has(key)) continue;
      if (isBackupComponent(entry.name))
        throw new Error("Backup path is outside the signing scope.");
      const before = await lstat(child, { bigint: true });
      const { mode } = before;
      const verify = (after: typeof before) => {
        if (
          before.dev !== after.dev ||
          before.ino !== after.ino ||
          before.size !== after.size ||
          before.mode !== after.mode ||
          before.mtimeNs !== after.mtimeNs ||
          before.ctimeNs !== after.ctimeNs
        )
          throw new Error(`Bundle inventory changed: ${child}`);
      };
      if (before.isDirectory()) {
        entries.set(key, String(mode));
        await visit(child);
      } else if (before.isSymbolicLink()) {
        const target = await readlink(child);
        if (isAbsolute(target) || target.split(sep).some(isBackupComponent))
          throw new Error(`Unsafe bundle link: ${child}`);
        const resolved = await realpath(child);
        if (!resolved.startsWith(`${root}${sep}`) || resolved.split(sep).some(isBackupComponent))
          throw new Error(`Bundle link leaves the signing scope: ${child}`);
        entries.set(key, `${mode}:${target}`);
      } else if (before.isFile() && before.nlink === 1n) {
        await using file = await open(
          child,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        verify(await file.stat({ bigint: true }));
        const hash = createHash("sha256");
        for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
        verify(await file.stat({ bigint: true }));
        entries.set(key, `${mode}:${hash.digest("hex")}`);
      } else {
        throw new Error("Unexpected or shared bundle member.");
      }
      verify(await lstat(child, { bigint: true }));
    }
  }
  await visit(root);
  return entries;
}

function compare(left: Map<string, string>, right: Map<string, string>) {
  if (left.size !== right.size || [...left].some(([path, value]) => right.get(path) !== value))
    throw new Error("Signing copy inventory differs from the expected bundle.");
}

export async function signStage(
  source: string,
  directory: string,
  stage: { worker: stagedFile; asar: stagedFile; header: string },
  destinations: Record<
    typeof pristineRole.executable | typeof pristineRole.plist | typeof pristineRole.seal,
    string
  >,
  fingerprint: (path: string) => Promise<observedRole>,
) {
  const original = await inventory(source, new Set());
  const scratch = await mkdtemp(join(directory, "signing-"));
  const copy = join(scratch, macBundleName);
  let failure: unknown;
  try {
    await run("/usr/bin/ditto", [source, copy], {
      timeout: 120_000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
    });
    compare(original, await inventory(copy, new Set()));
    await copyFile(stage.worker.path, join(copy, macRolePaths.worker));
    await copyFile(stage.asar.path, join(copy, macRolePaths.asar));
    const plist = join(copy, macRolePaths.plist);
    const xml = await readFile(plist, "utf8");
    const integrity =
      /(<key>ElectronAsarIntegrity<\/key>\s*<dict>\s*<key>Resources\/app\.asar<\/key>\s*<dict>\s*<key>algorithm<\/key>\s*<string>SHA256<\/string>\s*<key>hash<\/key>\s*<string>)([a-f0-9]{64})(<\/string>)/g;
    const matches = [...xml.matchAll(integrity)];
    if (matches.length !== 1 || matches[0]?.[2] !== macHeader)
      throw new Error("Unexpected plist ASAR integrity entry.");
    await writeFile(
      plist,
      xml.replace(integrity, (_match, before, _hash, after) => before + stage.header + after),
    );
    const mutable = new Set([macRolePaths.executable, macRolePaths.seal]);
    const before = await inventory(copy, mutable);
    for (const role of [pristineRole.worker, pristineRole.asar] as const) {
      if (before.get(macRolePaths[role]) !== `${0o100000 | stage[role].mode}:${stage[role].sha256}`)
        throw new Error(`Signing copy has unexpected ${role}.`);
    }
    for (const [path, value] of original) {
      if (
        !Object.values(macRolePaths).some((rolePath) => rolePath === path) &&
        before.get(path) !== value
      )
        throw new Error(`Staging changed a non-role path: ${path}.`);
    }
    await checkCodeSignature(copy, "sign");
    await checkCodeSignature(copy);
    compare(before, await inventory(copy, mutable));
    const signed = new Map<pristineRole, stagedFile>([
      [pristineRole.asar, stage.asar],
      [pristineRole.worker, stage.worker],
    ]);
    for (const role of [pristineRole.executable, pristineRole.plist, pristineRole.seal] as const) {
      const path = destinations[role];
      const original = join(copy, macRolePaths[role]);
      const value = await fingerprint(original);
      await copyFile(original, path, constants.COPYFILE_EXCL);
      signed.set(role, { ...value, path });
    }
    return signed;
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      await rm(scratch, { recursive: true, force: true });
    } catch (cleanup) {
      // biome-ignore lint/correctness/noUnsafeFinally: Return both signing and cleanup failures.
      throw failure ? new SuppressedError(cleanup, failure, "Signing cleanup failed.") : cleanup;
    }
  }
}
