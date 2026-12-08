import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  availabilityKind,
  bindingGroupTag,
  bindingOperation,
  type bindingSlot,
  bindingSlotLayout,
  bindingSource,
  canonicalJson,
  capabilityId,
  compareEdits,
  createBindingKey,
  helperMembers,
  isStableRuntimeVersion,
  macHeader,
  macRolePaths,
  macUnpackedPrefix,
  pristineRole,
  readRecord,
  type releaseGuard,
  type releaseImage,
  releaseRevisionPreimage,
  releaseRoleOrder,
  writesConflict,
} from "@geomodforge/contracts";

function requireImage(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function record(value: unknown, keys: readonly string[]) {
  const object = readRecord(value);
  requireImage(
    object &&
      Object.keys(object).length === keys.length &&
      keys.every((key) => Object.hasOwn(object, key)),
    "Unexpected release image object fields.",
  );
  return object;
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function canonicalBytes(value: unknown) {
  requireImage(typeof value === "string" && value.length > 0, "Expected canonical base64 bytes.");
  const bytes = Buffer.from(value, "base64");
  requireImage(bytes.toString("base64") === value, "Invalid canonical base64 bytes.");
  return bytes;
}

const slots = Object.keys(bindingSlotLayout) as bindingSlot[];
const helperPaths = helperMembers.map((path) => `${macUnpackedPrefix}${path}`).sort();

export function decodeImage(value: unknown): releaseImage {
  const envelope = record(value, ["formatVersion", "identity", "capabilities", "roles", "helpers"]);
  const identity = record(envelope.identity, [
    "bindings",
    "payloadRevision",
    "runtimeVersion",
    "implementedSdkVersion",
  ]);
  const key = createBindingKey();
  requireImage(
    envelope.formatVersion === 1 && canonicalJson(identity.bindings) === canonicalJson(key),
    "Unsupported release format or binding pins.",
  );
  const { payloadRevision, runtimeVersion, implementedSdkVersion } = identity;
  requireImage(
    digest(payloadRevision) &&
      isStableRuntimeVersion(runtimeVersion) &&
      typeof implementedSdkVersion === "string" &&
      implementedSdkVersion.length > 0,
    "Invalid image revision or version.",
  );
  const treasury = record(envelope.capabilities, [capabilityId.treasury])[capabilityId.treasury];
  requireImage(
    treasury === availabilityKind.available || treasury === availabilityKind.unavailable,
    "Invalid treasury availability.",
  );
  const enabled = treasury === availabilityKind.available;
  const seen = new Set<bindingSlot>();
  function guards(
    value: unknown,
    kind: (typeof bindingSource)[keyof typeof bindingSource],
    path: string,
  ) {
    requireImage(
      Array.isArray(value) && value.length > 0 && value.length <= slots.length,
      "Invalid guards.",
    );
    const limit =
      kind === bindingSource.looseWorker
        ? key.build.pristine.worker.sizeBytes
        : key.build.pristine.asar.sizeBytes;
    const parsed: releaseGuard[] = [];
    const source = { kind, path };
    for (const input of value as unknown[]) {
      const id = readRecord(input)?.id;
      const slot = slots.find((slot) => slot === id);
      requireImage(slot && !seen.has(slot), "Unknown or duplicate release guard slot.");
      const rule = bindingSlotLayout[slot];
      requireImage(
        rule.source.kind === kind &&
          rule.source.path === path &&
          (rule.group === bindingGroupTag.boot || enabled),
        "Guard assigned to the wrong source or capability.",
      );
      const fields = ["id", "startByte", "endByte", "expectedBytes", "operation"];
      if (rule.operation !== bindingOperation.verify) fields.push("replacementBytes");
      if (rule.operation === bindingOperation.insert) fields.push("side");
      const guard = record(input, fields);
      const { startByte, endByte, expectedBytes, replacementBytes, operation } = guard;
      requireImage(
        (startByte === 0 || positiveInteger(startByte)) &&
          positiveInteger(endByte) &&
          endByte > startByte &&
          endByte <= limit &&
          typeof expectedBytes === "string" &&
          canonicalBytes(expectedBytes).length === endByte - startByte &&
          operation === rule.operation,
        "Invalid release guard range or operation.",
      );
      const span = { id: slot, startByte, endByte, expectedBytes };
      let decoded: releaseGuard;
      if (rule.operation === bindingOperation.verify) {
        decoded = { ...span, operation: rule.operation };
      } else {
        requireImage(
          typeof replacementBytes === "string" && canonicalBytes(replacementBytes).length <= limit,
          "Invalid replacement bytes.",
        );
        if (rule.operation === bindingOperation.insert) {
          requireImage(guard.side === rule.side, "Invalid insert side.");
          decoded = { ...span, operation: rule.operation, replacementBytes, side: rule.side };
        } else {
          decoded = { ...span, operation: rule.operation, replacementBytes };
        }
      }
      const previous = parsed.at(-1);
      requireImage(
        (!previous || compareEdits(previous, decoded) < 0) &&
          !parsed.some((other) => writesConflict({ ...other, source }, { ...decoded, source })),
        "Out-of-order or overlapping release guards.",
      );
      parsed.push(decoded);
      seen.add(slot);
    }
    return parsed;
  }
  const originalRoles = envelope.roles;
  requireImage(
    Array.isArray(originalRoles) && originalRoles.length === releaseRoleOrder.length,
    "Invalid role inventory.",
  );
  const roles = releaseRoleOrder.map((role, index) => {
    const row: unknown = originalRoles[index];
    if (role === pristineRole.asar) {
      const packed = record(row, ["role", "headerSha256", "members"]);
      requireImage(
        packed.role === role &&
          packed.headerSha256 === macHeader &&
          Array.isArray(packed.members) &&
          packed.members.length <= slots.length,
        "Invalid ASAR role or header pin.",
      );
      let previous = "";
      const members = (packed.members as unknown[]).map((input) => {
        const { member, guards: rows } = record(input, ["member", "guards"]);
        requireImage(
          typeof member === "string" && member > previous,
          "Invalid packed member order.",
        );
        previous = member;
        return { member, guards: guards(rows, bindingSource.packed, member) };
      });
      return { role, headerSha256: macHeader, members };
    }
    if (role === pristineRole.worker) {
      const worker = record(row, ["role", "guards"]);
      requireImage(worker.role === role, "Unexpected worker role order.");
      return {
        role,
        guards: guards(worker.guards, bindingSource.looseWorker, macRolePaths.worker),
      };
    }
    requireImage(record(row, ["role"]).role === role, "Unexpected signed role order.");
    return { role };
  });
  requireImage(
    slots.every(
      (slot) =>
        seen.has(slot) === (enabled || bindingSlotLayout[slot].group === bindingGroupTag.boot),
    ),
    "Missing or unexpected release guard inventory.",
  );
  const originalHelpers = envelope.helpers;
  requireImage(
    Array.isArray(originalHelpers) && originalHelpers.length === (enabled ? helperPaths.length : 0),
    "Invalid helper inventory.",
  );
  const helpers = (originalHelpers as unknown[]).map((input, index) => {
    const { path, fingerprint } = record(input, ["path", "fingerprint"]);
    const { sizeBytes, sha256 } = record(fingerprint, ["sizeBytes", "sha256"]);
    requireImage(
      typeof path === "string" &&
        path === helperPaths[index] &&
        positiveInteger(sizeBytes) &&
        digest(sha256),
      "Invalid release helper.",
    );
    return { path, fingerprint: { sizeBytes, sha256 } };
  });
  const image: releaseImage = {
    formatVersion: 1,
    roles,
    helpers,
    identity: { bindings: key, runtimeVersion, implementedSdkVersion, payloadRevision },
    capabilities: { [capabilityId.treasury]: treasury },
  };
  requireImage(
    createHash("sha256").update(releaseRevisionPreimage(image)).digest("hex") === payloadRevision,
    "Release payload revision mismatch.",
  );
  return image;
}
