import { type bindingHook, bindingOperation, bindingSide } from "./binding-mappings.js";

export function effectiveEditPosition(hook: bindingHook) {
  return hook.operation === bindingOperation.insert && hook.side === bindingSide.after
    ? hook.endByte
    : hook.startByte;
}

export function writesConflict(a: bindingHook, b: bindingHook) {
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
