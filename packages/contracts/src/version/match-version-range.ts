const triple = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?![\s\S])/;

export function matchVersionRange(
  version: string,
  range: string,
): (typeof versionMatch)[keyof typeof versionMatch] {
  const caret = range.startsWith("^");
  const actual = triple.exec(version);
  const minimum = triple.exec(caret ? range.slice(1) : range);
  if (!actual || !minimum) return versionMatch.malformed;
  if (actual[0] === minimum[0]) return versionMatch.compatible;
  if (!caret) return versionMatch.incompatible;
  const fixed = minimum[1] !== "0" ? 1 : minimum[2] !== "0" ? 2 : 3;
  for (let index = 1; index <= 3; index++) {
    const left = actual[index] ?? "";
    const right = minimum[index] ?? "";
    if (left === right) continue;
    if (index <= fixed) return versionMatch.incompatible;
    return (left.length === right.length ? left > right : left.length > right.length)
      ? versionMatch.compatible
      : versionMatch.incompatible;
  }
  return versionMatch.incompatible;
}

export const versionMatch = {
  compatible: "compatible",
  incompatible: "incompatible",
  malformed: "malformed",
} as const;
