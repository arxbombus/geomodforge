import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  type bindingHook,
  bindingOperation,
  bindingSlotLayout,
  bindingSource,
  canonicalJson,
  capabilityId,
  effectiveEditPosition,
  macHeader,
  pristineRole,
  type releaseGuard,
  type releaseImage,
  releaseRoleOrder,
} from "@geomodforge/contracts";
import type { acceptedRelease } from "../agreement/check.js";

function compare(a: bindingHook, b: bindingHook) {
  return (
    effectiveEditPosition(a) - effectiveEditPosition(b) ||
    Number(b.operation === bindingOperation.insert) -
      Number(a.operation === bindingOperation.insert) ||
    (a.id < b.id ? -1 : Number(a.id > b.id))
  );
}

export function encodeImage({
  key,
  treasury,
  hooks,
  helpers,
  realms,
  runtimeVersion,
  implementedSdkVersion,
}: acceptedRelease) {
  function guard(hook: bindingHook): releaseGuard {
    const { id, startByte, endByte, expectedBytes, operation } = hook;
    const span = { id, startByte, endByte, expectedBytes };
    if (operation === bindingOperation.verify) return { ...span, operation };
    const snippet = realms.get(bindingSlotLayout[id].realm)?.snippets[id];
    if (!snippet) throw new Error(`Missing checked snippet ${id}`);
    const replacementBytes = Buffer.from(snippet).toString("base64");
    return operation === bindingOperation.insert
      ? { ...span, operation, side: hook.side, replacementBytes }
      : { ...span, operation, replacementBytes };
  }
  const packed = new Map<string, bindingHook[]>();
  for (const hook of hooks) {
    if (hook.source.kind !== bindingSource.packed) continue;
    const members = packed.get(hook.source.path);
    if (members) members.push(hook);
    else packed.set(hook.source.path, [hook]);
  }
  const roles: releaseImage["roles"] = releaseRoleOrder.map((role) => {
    if (role === pristineRole.asar)
      return {
        role,
        headerSha256: macHeader,
        members: [...packed.keys()].sort().map((member) => ({
          member,
          guards: (packed.get(member) ?? []).sort(compare).map(guard),
        })),
      };
    if (role === pristineRole.worker)
      return {
        role,
        guards: hooks
          .filter((hook) => hook.source.kind === bindingSource.looseWorker)
          .sort(compare)
          .map(guard),
      };
    return { role };
  });
  const envelope = {
    formatVersion: 1 as const,
    identity: { bindings: key, runtimeVersion, implementedSdkVersion },
    capabilities: { [capabilityId.treasury]: treasury },
    roles,
    helpers,
  };
  const payloadRevision = createHash("sha256").update(canonicalJson(envelope)).digest("hex");
  const image: releaseImage = { ...envelope, identity: { ...envelope.identity, payloadRevision } };
  return new TextEncoder().encode(`${canonicalJson(image)}\n`);
}
