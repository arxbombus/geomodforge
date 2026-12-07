import type { FileHandle } from "node:fs/promises";
import { readRange } from "../../release/binding-sources.ts";
import { checkValue } from "../../shared/install-errors.ts";

export async function verifyArm64MachO(file: FileHandle) {
  const header = await readRange(file, 0, 8);
  checkValue(0xfeedfacf, header.readUInt32LE(0), "thin Mach-O signature");
  checkValue(0x0100000c, header.readUInt32LE(4), "Mach-O CPU type");
}
