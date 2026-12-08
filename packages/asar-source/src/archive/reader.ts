import { constants } from "node:buffer";
import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { TextDecoder } from "node:util";

export const asarKind = { packed: "packed", unpacked: "unpacked", link: "link" } as const;
export type asarKind = (typeof asarKind)[keyof typeof asarKind];
export const asarAlgorithm = { sha256: "SHA256" } as const;
export const asarMember = {
  files: "files",
  link: "link",
  unpacked: "unpacked",
  size: "size",
  offset: "offset",
  integrity: "integrity",
  algorithm: "algorithm",
  hash: "hash",
  blockSize: "blockSize",
  blocks: "blocks",
} as const;

type AsarEntry = {
  link?: string;
  files?: Record<string, AsarEntry>;
  size?: number;
  offset?: string;
  unpacked?: boolean;
  integrity?: { algorithm?: string; hash?: string; blockSize?: number; blocks?: string[] };
};

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type AsarMember = { path: string; kind: asarKind };

/**
 * First invalid member found while validating the whole header. `checkPacked` applies the
 * header-only lookup that `readPacked` uses, so callers can tell whether a member they depend on
 * is still reachable and report its own diagnostic before acting on the archive-wide fault.
 */
export class AsarMemberError extends Error {
  readonly headerDigest: string;
  readonly member: string;
  readonly checkPacked: (path: string, maxBytes: number) => void;

  constructor(
    headerDigest: string,
    member: string,
    message: string,
    checkPacked: (path: string, maxBytes: number) => void,
  ) {
    super(message);
    this.headerDigest = headerDigest;
    this.member = member;
    this.checkPacked = checkPacked;
  }
}

class MemberFault extends Error {
  readonly member: string;

  constructor(member: string, message: string) {
    super(message);
    this.member = member;
  }
}

export function decode(bytes: Buffer): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function readRange(
  file: Pick<FileHandle, "read">,
  start: number,
  size: number,
): Promise<Buffer> {
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await file.read(bytes, offset, size - offset, start + offset);
    if (!bytesRead) throw new Error("truncated read");
    offset += bytesRead;
  }
  return bytes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function entryAt(header: AsarEntry, path: string): AsarEntry {
  let entry: AsarEntry | undefined = header;
  for (const part of path.split("/")) {
    const files: Record<string, AsarEntry> | undefined = entry?.files;
    entry = files && Object.hasOwn(files, part) ? files[part] : undefined;
  }
  if (!entry || typeof entry !== "object") throw new Error(`missing ASAR entry ${path}`);
  return entry;
}

/** Own defined fields of `value` named in `keys`, copied shallowly. */
function pick<T extends object>(value: T, keys: ReadonlyArray<keyof T>): T {
  return Object.fromEntries(
    keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]),
  ) as T;
}

/** Detached copy of an entry's own metadata, without recursing into unrelated values. */
function detach(entry: AsarEntry): AsarEntry {
  const copy = pick(entry, [
    asarMember.link,
    asarMember.size,
    asarMember.offset,
    asarMember.unpacked,
  ]);
  const { [asarMember.integrity]: integrity } = entry;
  if (isRecord(integrity)) {
    copy.integrity = pick(integrity, [
      asarMember.algorithm,
      asarMember.hash,
      asarMember.blockSize,
      asarMember.blocks,
    ]);
    if (Array.isArray(copy.integrity.blocks)) copy.integrity.blocks = [...copy.integrity.blocks];
  }
  return copy;
}

/** Header-only lookup of a packed member's payload range, relative to the data start. */
function locatePacked(header: unknown, available: number, path: string, maxBytes: number) {
  const entry = entryAt(header as AsarEntry, path);
  const {
    [asarMember.offset]: offset,
    [asarMember.size]: length,
    [asarMember.unpacked]: unpacked,
  } = entry;
  if (
    (unpacked !== undefined && unpacked !== false) ||
    typeof offset !== "string" ||
    !/^\d+$/.test(offset) ||
    typeof length !== "number" ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    !Number.isSafeInteger(maxBytes) ||
    length > maxBytes ||
    length > constants.MAX_LENGTH
  )
    throw new Error(`invalid packed ASAR entry ${path}`);
  const relative = Number(offset);
  if (!Number.isSafeInteger(relative) || relative > available || length > available - relative)
    throw new Error(`out-of-file ASAR entry ${path}`);
  return { relative, length };
}

export async function readAsar(archive: Pick<FileHandle, "read">, size: number) {
  if (!Number.isSafeInteger(size) || size < 16) throw new Error("invalid ASAR header lengths");
  const prefix = await readRange(archive, 0, 16);
  const headerSize = prefix.readUInt32LE(4);
  const payloadSize = prefix.readUInt32LE(8);
  const jsonSize = prefix.readInt32LE(12);
  const dataStart = 8 + headerSize;
  if (
    prefix.readUInt32LE(0) !== 4 ||
    jsonSize <= 0 ||
    jsonSize > 16 * 1024 * 1024 ||
    payloadSize !== 4 + Math.ceil(jsonSize / 4) * 4 ||
    headerSize !== 4 + payloadSize ||
    dataStart > size
  )
    throw new Error("invalid ASAR header lengths");

  const json = await readRange(archive, 16, jsonSize);
  const header: unknown = JSON.parse(decode(json));
  const headerDigest = sha256(json);
  const inventory: AsarMember[] = [];
  const available = size - dataStart;

  function fail(member: string, message: string): never {
    throw new MemberFault(member, message);
  }
  // Iterative pre-order walk, so header depth and width cannot exhaust the call stack. Each
  // component name is checked when its entry is visited, matching recursive fault order.
  type Pending = { value: unknown; path: string; name?: string };
  function visit({ value, path, name }: Pending, pending: Pending[]) {
    if (
      name !== undefined &&
      (!name || name === "." || name === ".." || /[/\\]/.test(name) || name.includes("\0"))
    )
      fail(path, `invalid ASAR component ${name}`);
    if (!isRecord(value)) fail(path, `invalid ASAR entry ${path}`);
    const {
      [asarMember.files]: files,
      [asarMember.link]: link,
      [asarMember.size]: length,
      [asarMember.offset]: offset,
      [asarMember.unpacked]: unpacked,
    } = value;
    if (files !== undefined || name === undefined) {
      if (!isRecord(files) || link !== undefined || length !== undefined || offset !== undefined)
        fail(path, `invalid ASAR directory ${path}`);
      const children = Object.entries(files);
      for (let index = children.length - 1; index >= 0; index--) {
        const [name, value] = children[index] as [string, unknown];
        pending.push({ value, path: path ? `${path}/${name}` : name, name });
      }
      return;
    }
    if (link !== undefined) {
      if (
        typeof link !== "string" ||
        length !== undefined ||
        offset !== undefined ||
        (unpacked !== undefined && typeof unpacked !== "boolean")
      )
        fail(path, `invalid ASAR link ${path}`);
      inventory.push({ path, kind: asarKind.link });
      return;
    }
    if (
      typeof length !== "number" ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      (unpacked !== undefined && typeof unpacked !== "boolean")
    )
      fail(path, `invalid packed ASAR entry ${path}`);
    if (unpacked) {
      if (offset !== undefined) fail(path, `invalid ASAR entry ${path}`);
      inventory.push({ path, kind: asarKind.unpacked });
      return;
    }
    if (typeof offset !== "string" || !/^\d+$/.test(offset))
      fail(path, `invalid packed ASAR entry ${path}`);
    const relative = Number(offset);
    if (!Number.isSafeInteger(relative) || relative > available || length > available - relative)
      fail(path, `out-of-file ASAR entry ${path}`);
    inventory.push({ path, kind: asarKind.packed });
  }
  function validate() {
    const pending: Pending[] = [{ value: header, path: "" }];
    for (let next = pending.pop(); next; next = pending.pop()) visit(next, pending);
  }

  try {
    validate();
  } catch (fault) {
    if (!(fault instanceof MemberFault)) throw fault;
    const checkPacked = (path: string, maxBytes: number) => {
      locatePacked(header, available, path, maxBytes);
    };
    throw new AsarMemberError(headerDigest, fault.member, fault.message, checkPacked);
  }
  const validated = header as AsarEntry;
  return {
    dataStart,
    headerDigest,
    members: () => inventory.map((member) => ({ ...member })),
    entryAt: (path: string) => detach(entryAt(validated, path)),
    copyHeader() {
      const copy = structuredClone(validated);
      return { header: copy, entryAt: (path: string) => entryAt(copy, path) };
    },
    async readPacked(path: string, maxBytes: number) {
      const { relative, length } = locatePacked(validated, available, path, maxBytes);
      return readRange(archive, dataStart + relative, length);
    },
  };
}

export async function readCheckedPacked(
  archive: Pick<Awaited<ReturnType<typeof readAsar>>, "readPacked" | "entryAt">,
  path: string,
  maxBytes: number,
  check: (expected: string, observed: string, label: string) => void,
) {
  const bytes = await archive.readPacked(path, maxBytes);
  const { integrity } = archive.entryAt(path);
  check(asarAlgorithm.sha256, integrity?.algorithm ?? "", `ASAR integrity algorithm for ${path}`);
  check(integrity?.hash ?? "", sha256(bytes), `ASAR integrity hash for ${path}`);
  return bytes;
}
