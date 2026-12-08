import { createHash } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { type FileHandle, lstat, open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { decode, readAsar, readCheckedPacked, readRange } from "@geoplanetical-modkit/asar-source";
import type { pristineRole } from "@geoplanetical-modkit/contracts";
import { helperMembers, macRolePaths } from "../../targets/macos/steam-1-2-2.js";
import { workerEntryPath } from "../../targets/macos/worker-paths.js";
import type { bindingTarget, observation } from "../../targets/target.js";
import { inspectPath, maxMemberBytes } from "./inspect-path.js";

export class SourceFault extends Error {
  readonly code: "binding/core-drift" | "binding/reader-disagreement";
  readonly subject: string;

  constructor(code: SourceFault["code"], subject: string) {
    super(subject);
    this.code = code;
    this.subject = subject;
  }
}

function stable(a: BigIntStats, b: BigIntStats) {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

async function fingerprint(file: FileHandle) {
  const hash = createHash("sha256");
  for await (const chunk of file.createReadStream({ start: 0, autoClose: false }))
    hash.update(chunk);
  return hash.digest("hex");
}

export async function openSources(
  bundle: string,
  target: bindingTarget,
  pathReader = inspectPath,
): Promise<observation> {
  const handles: FileHandle[] = [];
  const verify: (() => Promise<void>)[] = [];
  const root = resolve(bundle);

  async function acquire(relative: string, optional = false) {
    const path = join(root, relative);
    const before = await lstat(path, { bigint: true });
    if (!before.isFile() || (await realpath(path)) !== path) {
      // A stable wrong kind on an optional helper is a capability finding, not core drift.
      if (optional) throw new Error("not a regular file");
      throw new SourceFault("binding/core-drift", relative);
    }
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    handles.push(file);
    const recheck = async () => {
      if (
        !stable(before, await file.stat({ bigint: true })) ||
        !stable(before, await lstat(path, { bigint: true })) ||
        (await realpath(path)) !== path
      )
        throw new SourceFault("binding/core-drift", relative);
    };
    await recheck();
    verify.push(recheck);
    return { file, path, size: Number(before.size) };
  }

  async function core(role: pristineRole) {
    const opened = await acquire(macRolePaths[role]);
    const pin = target.build.pristine[role];
    if (opened.size !== pin.sizeBytes || (await fingerprint(opened.file)) !== pin.sha256)
      throw new SourceFault("binding/core-drift", role);
    return opened;
  }

  try {
    const asar = await core("asar");
    const worker = await core("worker");
    await core("executable");
    await core("plist");
    await core("seal");
    const archive = await readAsar(asar.file, asar.size);
    if (archive.headerDigest !== target.header)
      throw new SourceFault("binding/core-drift", "asar-header");
    const independent = pathReader(asar.path);
    if (independent.header !== archive.headerDigest)
      throw new SourceFault("binding/reader-disagreement", "asar-header");
    const members = new Map<string, Buffer>();
    const packed = new Set(["package.json"]);
    for (const { source } of [...target.boot, ...target.treasury]) {
      if (source.kind === "packed") packed.add(source.path);
    }
    for (const member of packed) {
      const bytes = await readCheckedPacked(
        archive,
        member,
        maxMemberBytes,
        (expected, observed) => {
          if (expected !== observed) throw new SourceFault("binding/core-drift", member);
        },
      );
      if (!independent.packed(member, bytes))
        throw new SourceFault("binding/reader-disagreement", member);
      members.set(member, bytes);
    }
    if (
      JSON.parse(decode(members.get("package.json") ?? Buffer.alloc(0)))?.version !==
      target.build.gameVersion
    )
      throw new SourceFault("binding/core-drift", "package.json");
    const record = archive.entryAt(workerEntryPath);
    if (record.unpacked !== true || record.size !== worker.size)
      throw new SourceFault("binding/core-drift", workerEntryPath);
    const workerBytes = await readRange(worker.file, 0, worker.size);
    if (!(await independent.worker(workerEntryPath, worker.path, workerBytes)))
      throw new SourceFault("binding/reader-disagreement", workerEntryPath);
    members.set(macRolePaths.worker, workerBytes);

    const helpers: observation["helpers"][number][] = [];
    const helperFindings: observation["helperFindings"][number][] = [];
    for (const member of helperMembers) {
      const path = `Contents/Resources/app.asar.unpacked/${member}`;
      let expected = "unpacked SHA256 record";
      let observed = "missing or unreadable";
      try {
        const entry = archive.entryAt(member);
        if (
          entry.unpacked !== true ||
          entry.integrity?.algorithm !== "SHA256" ||
          !entry.integrity.hash
        )
          throw new Error("invalid helper record");
        expected = `${entry.size}:${entry.integrity.hash}`;
        const opened = await acquire(path, true);
        const sha256 = await fingerprint(opened.file);
        observed = `${opened.size}:${sha256}`;
        if (expected !== observed) throw new Error("helper mismatch");
        helpers.push({ path, fingerprint: { sizeBytes: opened.size, sha256 } });
      } catch (error) {
        if (error instanceof SourceFault) throw error;
        helperFindings.push({
          code: "binding/helper-mismatch",
          severity: "error",
          stage: "inspect",
          message: `Inspect treasury helper ${member} and its unpacked ASAR record`,
          evidence: [{ kind: "comparison", subject: `treasury/${member}`, expected, observed }],
        });
      }
    }
    for (const recheck of verify) await recheck();
    return { members, helpers, helperFindings };
  } finally {
    await Promise.all(handles.map((handle) => handle.close()));
  }
}
