import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extractFile, getRawHeader, statFile, uncache } from "@electron/asar";

export const maxMemberBytes = 128 * 1024 * 1024;

export function inspectPath(archive: string) {
  uncache(archive);
  return {
    header: createHash("sha256").update(getRawHeader(archive).headerString).digest("hex"),
    packed(member: string, expected: Buffer) {
      const entry = statFile(archive, member, false);
      if (
        "offset" in entry &&
        !entry.unpacked &&
        entry.size === expected.length &&
        entry.size <= maxMemberBytes
      ) {
        return extractFile(archive, member, false).equals(expected);
      }
      return false;
    },
    async worker(member: string, path: string, expected: Buffer) {
      const entry = statFile(archive, member, false);
      return (
        "size" in entry &&
        entry.unpacked === true &&
        entry.size === expected.length &&
        (await readFile(path)).equals(expected)
      );
    },
  };
}
