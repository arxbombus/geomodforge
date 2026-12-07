import type { FileHandle } from "node:fs/promises";
import { decode, readRange } from "../release/binding-sources.ts";
import type { releaseProfile } from "../release/release-profile.ts";
import { checkValue } from "../shared/install-errors.ts";

export async function readPe(file: FileHandle, size: number) {
  async function read(start: number, length: number) {
    if (start + length > size) throw new Error("out-of-file PE range");
    return readRange(file, start, length);
  }

  const dos = await read(0, 64);
  if (dos.toString("ascii", 0, 2) !== "MZ") throw new Error("invalid DOS signature");
  const offset = dos.readUInt32LE(60);
  const coff = await read(offset, 24);
  if (coff.readUInt32LE(0) !== 0x4550) throw new Error("invalid PE signature");
  const machine = coff.readUInt16LE(4);
  return {
    machine,
    async checkIntegrity(expected: releaseProfile["archiveIntegrity"], headerDigest: string) {
      const sectionCount = coff.readUInt16LE(6);
      const optionalSize = coff.readUInt16LE(20);
      if (sectionCount > 96 || optionalSize < 136) throw new Error("invalid PE table sizes");
      const optional = await read(offset + 24, optionalSize);
      if (optional.readUInt16LE(0) !== 0x20b || optional.readUInt32LE(108) < 3) {
        throw new Error("invalid PE32+ resource directory");
      }
      const resourceRva = optional.readUInt32LE(128);
      const resourceSize = optional.readUInt32LE(132);
      if (!resourceRva || resourceSize < 16 || resourceSize > 16 * 1024 * 1024) {
        throw new Error("invalid PE resource size");
      }

      const sections = await read(offset + 24 + optionalSize, sectionCount * 40);
      async function readRva(rva: number, length: number) {
        const offsets: number[] = [];
        for (let i = 0; i < sections.length; i += 40) {
          const delta = rva - sections.readUInt32LE(i + 12);
          if (delta >= 0 && delta + length <= sections.readUInt32LE(i + 16)) {
            offsets.push(sections.readUInt32LE(i + 20) + delta);
          }
        }
        const [position] = offsets;
        if (position === undefined || offsets.length !== 1)
          throw new Error("invalid or ambiguous PE resource range");
        return { offset: position, bytes: await read(position, length) };
      }

      const { bytes: resources } = await readRva(resourceRva, resourceSize);
      function range(start: number, length: number) {
        if (start + length > resources.length)
          throw new Error("out-of-directory PE resource range");
        return resources.subarray(start, start + length);
      }
      function select(start: number, key: string | number, directory: boolean, exclusive = false) {
        const table = range(start, 16);
        const count = table.readUInt16LE(12) + table.readUInt16LE(14);
        const entries = range(start + 16, count * 8);
        const matches: number[] = [];
        for (let i = 0; i < entries.length; i += 8) {
          const id = entries.readUInt32LE(i);
          let name: string | number = id;
          if (id >= 0x80000000) {
            const nameOffset = id & 0x7fffffff;
            name = range(nameOffset + 2, range(nameOffset, 2).readUInt16LE() * 2).toString(
              "utf16le",
            );
          }
          if (name === key) matches.push(entries.readUInt32LE(i + 4));
        }
        checkValue(1, exclusive ? count : matches.length, `PE resource cardinality for ${key}`);
        const [target] = matches;
        if (target === undefined || matches.length !== 1)
          throw new Error(`missing PE resource ${key}`);
        if (target >= 0x80000000 !== directory) throw new Error("invalid PE resource node");
        return target & 0x7fffffff;
      }

      const type = select(0, expected.resourceType, true);
      const name = select(type, expected.resourceName, true, true);
      const data = range(select(name, expected.languageId, false, true), 16);
      const length = data.readUInt32LE(4);
      if (!length || length > 65536) throw new Error("invalid integrity payload size");
      const payload = await readRva(data.readUInt32LE(0), length);
      const records: unknown = JSON.parse(decode(payload.bytes));
      if (!Array.isArray(records)) throw new Error("invalid archive integrity record list");
      checkValue(1, records.length, "archive integrity record count");
      const record = records[0];
      if (
        !record ||
        typeof record.file !== "string" ||
        typeof record.alg !== "string" ||
        typeof record.value !== "string"
      )
        throw new Error("invalid archive integrity record");
      checkValue(expected.archivePath, record.file, "archive integrity path");
      checkValue(expected.algorithm, record.alg, "archive integrity algorithm");
      checkValue(expected.value, record.value, "archive integrity digest");
      checkValue(headerDigest, record.value, "archive integrity ASAR header digest");
      return payload;
    },
  };
}
