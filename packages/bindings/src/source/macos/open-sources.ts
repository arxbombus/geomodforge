import { createHash } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { type FileHandle, lstat, open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  asarAlgorithm,
  decode,
  readAsar,
  readCheckedPacked,
  readRange,
} from "@geomodforge/asar-source";
import {
  bindingCode,
  bindingSource,
  diagnosticSeverity,
  diagnosticStage,
  evidenceKind,
  macMember,
  macUnpackedPrefix,
  pristineRole,
} from "@geomodforge/contracts";
import { helperMembers, macRolePaths } from "../../targets/macos/steam-1-2-2.js";
import { workerEntryPath } from "../../targets/macos/worker-paths.js";
import type { bindingTarget, observation } from "../../targets/target.js";
import { inspectPath, maxMemberBytes } from "./inspect-path.js";

export class SourceFault extends Error {
  readonly code: typeof bindingCode.coreDrift | typeof bindingCode.readerDisagreement;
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
      throw new SourceFault(bindingCode.coreDrift, relative);
    }
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    handles.push(file);
    const recheck = async () => {
      if (
        !stable(before, await file.stat({ bigint: true })) ||
        !stable(before, await lstat(path, { bigint: true })) ||
        (await realpath(path)) !== path
      )
        throw new SourceFault(bindingCode.coreDrift, relative);
    };
    await recheck();
    verify.push(recheck);
    return { file, path, size: Number(before.size) };
  }

  async function core(role: pristineRole) {
    const opened = await acquire(macRolePaths[role]);
    const pin = target.build.pristine[role];
    if (opened.size !== pin.sizeBytes || (await fingerprint(opened.file)) !== pin.sha256)
      throw new SourceFault(bindingCode.coreDrift, role);
    return opened;
  }

  try {
    const asar = await core(pristineRole.asar);
    const worker = await core(pristineRole.worker);
    await core(pristineRole.executable);
    await core(pristineRole.plist);
    await core(pristineRole.seal);
    const archive = await readAsar(asar.file, asar.size);
    if (archive.headerDigest !== target.header)
      throw new SourceFault(bindingCode.coreDrift, "asar-header");
    const independent = pathReader(asar.path);
    if (independent.header !== archive.headerDigest)
      throw new SourceFault(bindingCode.readerDisagreement, "asar-header");
    const members = new Map<string, Buffer>();
    const packed = new Set<string>([macMember.manifest]);
    for (const { source } of [...target.boot, ...target.treasury]) {
      if (source.kind === bindingSource.packed) packed.add(source.path);
    }
    for (const member of packed) {
      const bytes = await readCheckedPacked(
        archive,
        member,
        maxMemberBytes,
        (expected, observed) => {
          if (expected !== observed) throw new SourceFault(bindingCode.coreDrift, member);
        },
      );
      if (!independent.packed(member, bytes))
        throw new SourceFault(bindingCode.readerDisagreement, member);
      members.set(member, bytes);
    }
    if (
      JSON.parse(decode(members.get(macMember.manifest) ?? Buffer.alloc(0)))?.version !==
      target.build.gameVersion
    )
      throw new SourceFault(bindingCode.coreDrift, macMember.manifest);
    const record = archive.entryAt(workerEntryPath);
    if (record.unpacked !== true || record.size !== worker.size)
      throw new SourceFault(bindingCode.coreDrift, workerEntryPath);
    const workerBytes = await readRange(worker.file, 0, worker.size);
    if (!(await independent.worker(workerEntryPath, worker.path, workerBytes)))
      throw new SourceFault(bindingCode.readerDisagreement, workerEntryPath);
    members.set(macRolePaths.worker, workerBytes);

    const helpers: observation["helpers"][number][] = [];
    const helperFindings: observation["helperFindings"][number][] = [];
    for (const member of helperMembers) {
      const path = `${macUnpackedPrefix}${member}`;
      let expected = "unpacked SHA256 record";
      let observed = "missing or unreadable";
      try {
        const entry = archive.entryAt(member);
        if (
          entry.unpacked !== true ||
          entry.integrity?.algorithm !== asarAlgorithm.sha256 ||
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
          code: bindingCode.helperMismatch,
          severity: diagnosticSeverity.error,
          stage: diagnosticStage.inspect,
          message: `Inspect treasury helper ${member} and its unpacked ASAR record`,
          evidence: [
            { kind: evidenceKind.comparison, subject: `treasury/${member}`, expected, observed },
          ],
        });
      }
    }
    for (const recheck of verify) await recheck();
    return { members, helpers, helperFindings };
  } finally {
    await Promise.all(handles.map((handle) => handle.close()));
  }
}
