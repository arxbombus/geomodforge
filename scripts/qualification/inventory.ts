import { createHash } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { lstat, open, readdir, readlink } from "node:fs/promises";
import { dirname, isAbsolute, join, sep } from "node:path";
import { bundleName, checkMode, manifestName, Refusal, rejectBackup, type role } from "./paths.ts";

// Link targets are read as bytes and must decode losslessly, so a target that differs only in
// invalid UTF-8 cannot share a recorded entry with another.
async function linkTarget(path: string, role: role) {
  const bytes = await readlink(path, { encoding: "buffer" });
  const target = bytes.toString("utf8");
  if (!Buffer.from(target, "utf8").equals(bytes)) throw new Refusal("invalid-link", role);
  return target;
}

export function sha256(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

const volatileManifestFields = ["LastPlayed"] as const;
const volatileManifestValue = new RegExp(
  `(^[\\t ]*"(?:${volatileManifestFields.join("|")})"[\\t ]+")\\d+("[\\t ]*\\r?$)`,
  "gm",
);

function normalizeManifest(bytes: Buffer) {
  return Buffer.from(bytes.toString("latin1").replace(volatileManifestValue, "$1$2"), "latin1");
}

function sameSnapshot(a: BigIntStats, b: BigIntStats) {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.mode === b.mode &&
    a.nlink === b.nlink &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

type entry = { path: string; mode: number } & (
  | { kind: "directory" }
  | { kind: "file"; sizeBytes: number; sha256: string }
  | { kind: "link"; target: string }
);

export async function inventory(
  layout: { bundle: string; manifestPath: string },
  role: role,
  identities = new Set<string>(),
  modes: "normalized" | "exact" = "normalized",
) {
  const entries: entry[] = [];
  const snapshots = new Map<string, BigIntStats>();
  const { bundle, manifestPath } = layout;

  async function verifyLink(path: string, target: string) {
    rejectBackup(target, role);
    let dir = dirname(path);
    let parts = target.split(sep);
    let hops = 1;
    if (isAbsolute(target)) throw new Refusal("invalid-link", role);
    while (parts.length) {
      const part = parts.shift();
      if (!part || part === ".") continue;
      if (part === "..") {
        if (dir === bundle) throw new Refusal("invalid-link", role);
        dir = dirname(dir);
        continue;
      }
      const next = join(dir, part);
      rejectBackup(next, role);
      const info = await lstat(next, { bigint: true });
      if (info.isSymbolicLink()) {
        const nextTarget = await linkTarget(next, role);
        rejectBackup(nextTarget, role);
        if (isAbsolute(nextTarget) || ++hops > 40) throw new Refusal("invalid-link", role);
        parts = [...nextTarget.split(sep), ...parts];
      } else {
        if (parts.length && !info.isDirectory()) throw new Refusal("invalid-link", role);
        dir = next;
      }
    }
  }

  async function visit(path: string, logical: string) {
    rejectBackup(path, role);
    const before = await lstat(path, { bigint: true });
    snapshots.set(path, before);
    const identity = `${before.dev}:${before.ino}`;
    if (identities.has(identity) || (before.isFile() && before.nlink !== 1n)) {
      throw new Refusal("shared-identity", role);
    }
    identities.add(identity);
    const common = {
      path: logical,
      mode: Number(before.mode & (modes === "exact" ? 0o7777n : 0o7555n)),
    };
    if (before.isSymbolicLink() && path !== bundle && path !== manifestPath) {
      const target = await linkTarget(path, role);
      try {
        await verifyLink(path, target);
      } catch {
        throw new Refusal("invalid-link", role);
      }
      entries.push({ ...common, kind: "link", target });
      return;
    }
    checkMode(before.mode, role);
    if (before.isDirectory() && path !== manifestPath) {
      entries.push({ ...common, kind: "directory" });
      for (const name of (await readdir(path)).sort())
        await visit(join(path, name), `${logical}/${name}`);
      return;
    }
    if (!before.isFile() || path === bundle || before.size > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Refusal("invalid-entry", role);
    }
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!sameSnapshot(before, await file.stat({ bigint: true })))
        throw new Refusal("input-changed", role);
      const digest = createHash("sha256");
      let sizeBytes = Number(before.size);
      if (path === manifestPath) {
        const contents = normalizeManifest(await file.readFile());
        digest.update(contents);
        sizeBytes = contents.length;
      } else {
        for await (const chunk of file.createReadStream({ autoClose: false })) digest.update(chunk);
      }
      if (!sameSnapshot(before, await file.stat({ bigint: true })))
        throw new Refusal("input-changed", role);
      entries.push({
        ...common,
        kind: "file",
        sizeBytes,
        sha256: digest.digest("hex"),
      });
    } finally {
      await file.close();
    }
  }

  async function verify() {
    for (const [path, before] of snapshots) {
      const after = await lstat(path, { bigint: true, throwIfNoEntry: false });
      if (!after || !sameSnapshot(before, after)) throw new Refusal("input-changed", role);
    }
  }

  await visit(bundle, `game/${bundleName}`);
  await visit(manifestPath, `manifest/${manifestName}`);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  await verify();
  return { entries, inventorySha256: sha256(JSON.stringify(entries)), verify };
}
