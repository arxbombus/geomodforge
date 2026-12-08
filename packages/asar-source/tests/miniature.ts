import type { FileHandle } from "node:fs/promises";

export function frame(json: Buffer) {
  const aligned = Math.ceil(json.length / 4) * 4;
  const bytes = Buffer.alloc(16 + aligned);
  bytes.writeUInt32LE(4, 0);
  bytes.writeUInt32LE(8 + aligned, 4);
  bytes.writeUInt32LE(4 + aligned, 8);
  bytes.writeUInt32LE(json.length, 12);
  json.copy(bytes, 16);
  return bytes;
}

export function memory(bytes: Buffer, maxRead = Infinity, tailStart = -1) {
  const positions: number[] = [];
  const file = {
    async read(buffer: Buffer, offset: number, length: number, position: number) {
      positions.push(position);
      const count = Math.min(length, maxRead);
      const bytesRead =
        position === tailStart
          ? Buffer.from("x").copy(buffer, offset, 0, count)
          : position < bytes.length
            ? bytes.copy(buffer, offset, position, position + count)
            : 0;
      return { bytesRead, buffer };
    },
  };
  return { file: file as Pick<FileHandle, "read">, positions };
}
