import { Buffer } from "node:buffer";
import {
  bindingOperation,
  type bindingSource,
  compareEdits,
  effectiveEditPosition,
  type releaseGuard,
  writesConflict,
} from "@geomodforge/contracts";

export function applyGuards(
  original: Buffer,
  guards: readonly releaseGuard[],
  source: { kind: (typeof bindingSource)[keyof typeof bindingSource]; path: string },
) {
  for (const [index, guard] of guards.entries()) {
    const previous = guards[index - 1];
    const { startByte, endByte, expectedBytes } = guard;
    if (
      startByte < 0 ||
      endByte <= startByte ||
      endByte > original.length ||
      !original.subarray(startByte, endByte).equals(Buffer.from(expectedBytes, "base64"))
    ) {
      throw new Error(`Original guard bytes disagree at ${source.path}:${guard.id}`);
    }
    if (
      (previous && compareEdits(previous, guard) >= 0) ||
      guards
        .slice(0, index)
        .some((earlier) => writesConflict({ ...earlier, source }, { ...guard, source }))
    ) {
      throw new Error(`Overlapping or unordered edits for ${source.path}:${guard.id}`);
    }
  }
  let cursor = 0;
  const parts: Buffer[] = [];
  for (const guard of guards) {
    if (guard.operation === bindingOperation.verify) continue;
    const position = effectiveEditPosition(guard);
    parts.push(original.subarray(cursor, position), Buffer.from(guard.replacementBytes, "base64"));
    cursor = guard.operation === bindingOperation.replace ? guard.endByte : position;
  }
  parts.push(original.subarray(cursor));
  return Buffer.concat(parts);
}
