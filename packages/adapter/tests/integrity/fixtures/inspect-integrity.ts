export function locate(bytes: Buffer) {
  const coff = bytes.readUInt32LE(0x3c) + 4;
  const optional = coff + 20;
  const sections = optional + bytes.readUInt16LE(coff + 16);
  function fileOffset(rva: number) {
    for (let index = 0; index < bytes.readUInt16LE(coff + 2); index++) {
      const section = sections + index * 40;
      const delta = rva - bytes.readUInt32LE(section + 12);
      if (delta >= 0 && delta < bytes.readUInt32LE(section + 16)) {
        return bytes.readUInt32LE(section + 20) + delta;
      }
    }
    throw new Error("Unmapped RVA");
  }
  const root = fileOffset(bytes.readUInt32LE(optional + 112 + 2 * 8));
  function entry(directory: number, key: string | number) {
    const count = bytes.readUInt16LE(directory + 12) + bytes.readUInt16LE(directory + 14);
    for (let index = 0; index < count; index++) {
      const slot = directory + 16 + index * 8;
      const id = bytes.readUInt32LE(slot);
      const address = root + (id & 0x7fffffff);
      const label =
        id < 0x80000000
          ? id
          : bytes.toString("utf16le", address + 2, address + 2 + bytes.readUInt16LE(address) * 2);
      if (label === key) return root + (bytes.readUInt32LE(slot + 4) & 0x7fffffff);
    }
    throw new Error(`Missing resource ${key}`);
  }
  const type = entry(root, "INTEGRITY");
  const language = entry(type, "ELECTRONASAR");
  const leaf = entry(language, 1033);
  const payload = fileOffset(bytes.readUInt32LE(leaf));
  const length = bytes.readUInt32LE(leaf + 4);
  const json = bytes.toString("utf8", payload, payload + length);
  const offset = payload + json.indexOf('"value":"') + '"value":"'.length;
  return { root, type, language, leaf, payload, length, json, offset };
}
