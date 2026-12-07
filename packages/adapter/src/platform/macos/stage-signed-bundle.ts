import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  lstat,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import type { checkedTarget, stageDirectory } from "../../transaction/install-transaction.ts";
import { checkCodeSignature } from "./code-signature.ts";

const run = promisify(execFile);

async function inventory(root: string, excluded: Set<string>) {
  const entries = new Map<string, string>();
  async function visit(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      const key = relative(root, child);
      if (excluded.has(key)) continue;
      const { mode } = await lstat(child);
      if (entry.isDirectory()) {
        entries.set(key, String(mode));
        await visit(child);
      } else if (entry.isSymbolicLink()) {
        entries.set(key, `${mode}:${await readlink(child)}`);
      } else if (entry.isFile()) {
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(child)) hash.update(chunk);
        entries.set(key, `${mode}:${hash.digest("hex")}`);
      } else {
        throw new Error("Unexpected bundle member type.");
      }
    }
  }
  await visit(root);
  return entries;
}

export async function stageSignedBundle(
  target: Pick<checkedTarget, "gameRoot" | "profile">,
  directory: Pick<stageDirectory, "path" | "openStageFile">,
  bundle: NonNullable<checkedTarget["profile"]["bundle"]>,
  worker: string,
  asar: string,
  digest: string,
) {
  const source = join(target.gameRoot, bundle.path);
  const scratch = await mkdtemp(join(directory.path, "signing-"));
  const copy = join(scratch, bundle.path);
  const memberPath = (path: string) => relative(bundle.path, path);
  const outputs = [
    ["executable", target.profile.executable.path, "integrity-carrier"],
    ["plist", bundle.plist.path, "info.plist"],
    ["seal", bundle.seal.path, "code-resources"],
  ] as const;
  let failure: unknown;
  try {
    // Earlier adopters of this ASAR/plist/signing sequence include geoplanetical-mods.
    await run("/usr/bin/ditto", [source, copy], {
      timeout: 120_000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
    });
    await copyFile(worker, join(copy, memberPath(target.profile.looseWorker.path)));
    await copyFile(asar, join(copy, memberPath(target.profile.asar.path)));
    const plist = join(copy, memberPath(bundle.plist.path));
    const xml = await readFile(plist, "utf8");
    const integrity =
      /(<key>ElectronAsarIntegrity<\/key>\s*<dict>\s*<key>Resources\/app\.asar<\/key>\s*<dict>\s*<key>algorithm<\/key>\s*<string>SHA256<\/string>\s*<key>hash<\/key>\s*<string>)([a-f0-9]{64})(<\/string>)/g;
    const matches = [...xml.matchAll(integrity)];
    if (matches.length !== 1 || matches[0]?.[2] !== target.profile.asar.headerJsonSha256) {
      throw new Error("Unexpected plist ASAR integrity entry.");
    }
    await writeFile(
      plist,
      xml.replace(integrity, (_match, before, _hash, after) => before + digest + after),
    );
    const excluded = new Set([
      memberPath(target.profile.executable.path),
      memberPath(bundle.seal.path),
    ]);
    const before = await inventory(copy, excluded);
    await checkCodeSignature(copy, "sign");
    await checkCodeSignature(copy);
    const after = await inventory(copy, excluded);
    if (
      before.size !== after.size ||
      [...before].some(([path, value]) => after.get(path) !== value)
    ) {
      throw new Error("Signing changed an unexpected bundle member.");
    }
    const staged = [];
    for (const [role, input, name] of outputs) {
      const file = await directory.openStageFile(name);
      try {
        const bytes = await readFile(join(copy, memberPath(input)));
        await file.writeFile(bytes);
        await file.sync();
        staged.push([
          role,
          {
            path: join(directory.path, name),
            sizeBytes: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            snapshot: await file.stat({ bigint: true }),
          },
        ] as const);
      } finally {
        await file.close();
      }
    }
    return staged;
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      await rm(scratch, { recursive: true, force: true });
    } catch (cleanup) {
      // biome-ignore lint/correctness/noUnsafeFinally: Surface cleanup failure after successful staging.
      if (!failure) throw cleanup;
      // biome-ignore lint/correctness/noUnsafeFinally: Preserve both failures.
      throw new Error(`${String(failure)}; signing copy cleanup: ${String(cleanup)}`, {
        cause: failure,
      });
    }
  }
}
