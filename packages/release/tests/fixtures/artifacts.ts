import { createHash } from "node:crypto";
import {
  availabilityKind,
  bindingGroupTag,
  type bindingHook,
  bindingOperation,
  type bindingSlot,
  bindingSlotLayout,
  canonicalJson,
  capabilityId,
  createBindingKey,
  helperMembers,
  macUnpackedPrefix,
  type realmBuildOutput,
  runtimeRealms,
} from "@geomodforge/contracts";

export function inputFixture(enabled = false) {
  const key = createBindingKey();
  const helpers = enabled
    ? helperMembers
        .map((member) => ({
          path: macUnpackedPrefix + member,
          fingerprint: { sizeBytes: 3, sha256: "a".repeat(64) },
        }))
        .sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)))
    : [];
  const boot = { hooks: [] as bindingHook[], symbolSlots: {}, unpackedEvidence: [] };
  const optional = {
    hooks: [] as bindingHook[],
    symbolSlots: {},
    unpackedEvidence: helpers,
    workerLedger: {},
  };
  const treasury = enabled ? availabilityKind.available : availabilityKind.unavailable;
  const pack = {
    key,
    boot,
    capabilities: { [capabilityId.treasury]: enabled ? optional : undefined },
  };
  const report = {
    key,
    bootstrap: { kind: availabilityKind.available },
    capabilities: { [capabilityId.treasury]: { kind: treasury } },
  };
  const realms = runtimeRealms.map((realm) => ({
    label: { key, realm },
    code: "runtime",
    snippets: {} as realmBuildOutput["snippets"],
    receipt: {
      treasury,
      packSha256: "",
      helpers: structuredClone(helpers),
      runtimeVersion: "1",
      implementedSdkVersion: "2",
    },
  }));
  Object.entries(bindingSlotLayout).forEach(([id, slot], index) => {
    if (!enabled && slot.group !== bindingGroupTag.boot) return;
    const binding = id as bindingSlot;
    const startByte = 2 + index * 4;
    const hook = {
      id: binding,
      slot: binding,
      ...slot,
      startByte,
      endByte: startByte + 1,
      expectedBytes: Buffer.from("x").toString("base64"),
    };
    const destination = slot.group === bindingGroupTag.boot ? boot : optional;
    destination.hooks.push(hook);
    const realm = realms.find((output) => output.label.realm === slot.realm);
    if (realm && slot.operation !== bindingOperation.verify) realm.snippets[binding] = "!";
  });
  const stamp = () => {
    const digest = createHash("sha256").update(canonicalJson(pack)).digest("hex");
    for (const output of realms) output.receipt.packSha256 = digest;
  };
  stamp();
  return { pack, report, realms, optional, stamp };
}
