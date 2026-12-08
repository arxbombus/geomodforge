import { type bindingHook, bindingOperation, bindingSide } from "./binding-mappings.js";

type edit = Pick<bindingHook, "startByte" | "endByte" | "id"> &
  (
    | {
        operation: typeof bindingOperation.insert;
        side: typeof bindingSide.before | typeof bindingSide.after;
      }
    | { operation: typeof bindingOperation.verify | typeof bindingOperation.replace }
  );

export function effectiveEditPosition(hook: edit) {
  return hook.operation === bindingOperation.insert && hook.side === bindingSide.after
    ? hook.endByte
    : hook.startByte;
}

export function writesConflict(
  a: edit & { source: bindingHook["source"] },
  b: edit & { source: bindingHook["source"] },
) {
  if (
    a.source.path !== b.source.path ||
    a.operation === bindingOperation.verify ||
    b.operation === bindingOperation.verify
  )
    return false;
  if (a.operation === bindingOperation.insert && b.operation === bindingOperation.insert)
    return effectiveEditPosition(a) === effectiveEditPosition(b);
  if (a.operation === bindingOperation.insert)
    return effectiveEditPosition(a) > b.startByte && effectiveEditPosition(a) < b.endByte;
  if (b.operation === bindingOperation.insert)
    return effectiveEditPosition(b) > a.startByte && effectiveEditPosition(b) < a.endByte;
  return a.startByte < b.endByte && b.startByte < a.endByte;
}

export function compareEdits(a: edit, b: edit) {
  return (
    effectiveEditPosition(a) - effectiveEditPosition(b) ||
    Number(b.operation === bindingOperation.insert) -
      Number(a.operation === bindingOperation.insert) ||
    (a.id < b.id ? -1 : Number(a.id > b.id))
  );
}
