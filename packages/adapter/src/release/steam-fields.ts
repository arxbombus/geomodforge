function unquote(token: string) {
  return token.slice(1, -1).replace(/\\(["\\])/g, "$1");
}

export function readSteamFields(bytes: Buffer, root: string) {
  const tokens = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .matchAll(/\s*("(?:[^"\\]|\\.)*"|[{}]|\S)/gy);
  const next = () => tokens.next().value?.[1];
  function object(depth: number): Map<string, unknown> {
    if (depth > 32) throw new Error("manifest nesting exceeds limit");
    const fields = new Map<string, unknown>();
    for (let key = next(); key !== "}"; key = next()) {
      if (!key?.startsWith('"') || key.length < 2) throw new Error("invalid manifest key");
      key = unquote(key).toLowerCase();
      if (fields.has(key)) throw new Error(`duplicate manifest key ${key}`);
      const value = next();
      if (value === "{") fields.set(key, object(depth + 1));
      else if (value?.startsWith('"') && value.length >= 2) fields.set(key, unquote(value));
      else throw new Error("invalid manifest value");
    }
    return fields;
  }
  if (next()?.toLowerCase() !== `"${root}"` || next() !== "{") {
    throw new Error("invalid Steam document");
  }
  const data = object(0);
  if (next() !== undefined) throw new Error("Unexpected Steam document suffix.");
  return data;
}
