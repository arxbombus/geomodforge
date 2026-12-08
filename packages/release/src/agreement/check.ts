import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  availabilityKind,
  bindingGroupTag,
  type bindingHook,
  bindingOperation,
  bindingSlotLayout,
  bindingSource,
  canonicalJson,
  capabilityId,
  createBindingKey,
  diagnosticSeverity,
  diagnosticStage,
  evidenceKind,
  helperMembers,
  macRolePaths,
  macUnpackedPrefix,
  pristineRole,
  readRecord,
  type realmBuildOutput,
  releaseCode,
  type result,
  resultKind,
  type runtimeRealm,
  runtimeRealms,
  sortHelperInventory,
  type unpackedEvidence,
  writesConflict,
} from "@geomodforge/contracts";

type boundRealm = realmBuildOutput & { receipt: NonNullable<realmBuildOutput["receipt"]> };
export type acceptedRelease = {
  key: ReturnType<typeof createBindingKey>;
  treasury: boundRealm["receipt"]["treasury"];
  hooks: readonly bindingHook[];
  helpers: readonly unpackedEvidence[];
  realms: ReadonlyMap<runtimeRealm, boundRealm>;
  runtimeVersion: string;
  implementedSdkVersion: string;
};

type inputs = { pack: unknown; report: unknown; realms: readonly unknown[] };
const slots = Object.entries(bindingSlotLayout);
const helperPaths = new Set<string>(helperMembers.map((member) => macUnpackedPrefix + member));
const key = createBindingKey();
const pinnedKey = canonicalJson(key);
const sha256 = /^[a-f0-9]{64}$/;

function refusal(
  code: releaseCode,
  subject: string,
  expected: string,
  observed: string,
): result<never, releaseCode> {
  return {
    kind: resultKind.refused,
    diagnostic: {
      code,
      severity: diagnosticSeverity.error,
      stage: diagnosticStage.build,
      message: `Inspect ${subject}`,
      evidence: [{ kind: evidenceKind.comparison, subject, expected, observed }],
    },
  };
}

function availability(value: unknown) {
  const kind = readRecord(value)?.kind;
  return kind === availabilityKind.available || kind === availabilityKind.unavailable
    ? kind
    : undefined;
}

type comparison = [subject: string, expected: string, observed: string];

function groupIssue(
  group: Record<string, unknown> | undefined,
  groupId: typeof bindingGroupTag.boot | typeof capabilityId.treasury,
  realms: ReadonlyMap<runtimeRealm, boundRealm>,
): comparison | undefined {
  const members = slots.filter(([, slot]) => slot.group === groupId);
  const hooks: unknown = group?.hooks;
  if (!Array.isArray(hooks)) return [`${groupId}.hooks`, "hook array", "absent or invalid"];
  for (const [id, slot] of members) {
    const subject = `${slot.realm}/${id}`;
    const matching = hooks.filter((hook: unknown) => readRecord(hook)?.id === id);
    const hook = readRecord(matching[0]);
    if (matching.length !== 1 || !hook)
      return [subject, "one hook", matching.length ? "duplicate hooks" : "absent hook"];
    const expected = {
      slot: id,
      operation: slot.operation,
      source: slot.source,
      side: "side" in slot ? slot.side : undefined,
    };
    for (const [field, value] of Object.entries(expected)) {
      if (
        canonicalJson(hook[field]) !== canonicalJson(value) ||
        (field === "side" && value === undefined && field in hook)
      )
        return [
          `${subject}.${field}`,
          canonicalJson(value) ?? "no field",
          canonicalJson(hook[field]) ?? (field in hook ? "undefined field" : "absent field"),
        ];
    }
    if (slot.operation === bindingOperation.verify) continue;
    for (const realm of runtimeRealms) {
      const snippet = readRecord(realms.get(realm)?.snippets)?.[id];
      if (realm === slot.realm) {
        if (typeof snippet !== "string" || !snippet.length)
          return [
            subject,
            "nonempty write snippet",
            snippet === undefined ? "absent snippet" : "empty or invalid snippet",
          ];
      } else if (snippet !== undefined) {
        return [`${realm}/${id}`, `snippet only in ${slot.realm}`, "misplaced snippet"];
      }
    }
  }
  if (hooks.length !== members.length) {
    const extra = hooks.find(
      (hook: unknown) => !members.some(([id]) => readRecord(hook)?.id === id),
    );
    return [
      `${groupId}.hooks`,
      "only the group's hook slots",
      canonicalJson(readRecord(extra)?.id) ?? "invalid extra hook",
    ];
  }
}

function validEdit(hook: bindingHook) {
  if (
    !Number.isSafeInteger(hook.startByte) ||
    !Number.isSafeInteger(hook.endByte) ||
    hook.startByte < 0 ||
    hook.endByte <= hook.startByte ||
    (hook.source.kind === bindingSource.looseWorker &&
      hook.endByte > key.build.pristine[pristineRole.worker].sizeBytes) ||
    typeof hook.expectedBytes !== "string"
  )
    return false;
  const bytes = Buffer.from(hook.expectedBytes, "base64");
  return (
    bytes.length === hook.endByte - hook.startByte &&
    bytes.toString("base64") === hook.expectedBytes
  );
}

function helperIssue(value: unknown): comparison | undefined {
  if (!Array.isArray(value))
    return [`${capabilityId.treasury}.unpackedEvidence`, "helper array", "absent or invalid"];
  const seen = new Set<string>();
  for (const item of value) {
    const helper = readRecord(item);
    const path = helper?.path;
    const pin = readRecord(helper?.fingerprint);
    if (typeof path !== "string")
      return ["unpackedEvidence.path", "pinned helper path", canonicalJson(path) ?? "absent"];
    if (!helperPaths.has(path)) return [path, "pinned helper path", "unexpected helper"];
    if (seen.has(path)) return [path, "one helper row", "duplicate helper"];
    if (
      typeof pin?.sizeBytes !== "number" ||
      !Number.isSafeInteger(pin.sizeBytes) ||
      pin.sizeBytes < 0
    )
      return [
        `${path}.sizeBytes`,
        "nonnegative safe integer",
        canonicalJson(pin?.sizeBytes) ?? "absent",
      ];
    if (typeof pin.sha256 !== "string" || !sha256.test(pin.sha256))
      return [`${path}.sha256`, "lowercase SHA-256", canonicalJson(pin.sha256) ?? "absent"];
    seen.add(path);
  }
  for (const path of helperPaths)
    if (!seen.has(path)) return [path, "one helper row", "absent helper"];
}

export function checkAgreement(input: inputs): result<acceptedRelease, releaseCode> {
  if (input.report == null)
    return refusal(releaseCode.reportRequired, "report", "report", "absent");
  const pack = readRecord(input.pack);
  const report = readRecord(input.report);
  const capabilities = readRecord(pack?.capabilities);
  const bootAvailability = availability(report?.bootstrap);
  const treasury = availability(readRecord(report?.capabilities)?.[capabilityId.treasury]);
  if (!pack || !capabilities || !bootAvailability || !treasury || !Array.isArray(input.realms))
    return refusal(
      releaseCode.invalidInput,
      "envelope",
      "pack, report and realm records",
      "invalid",
    );
  for (const [subject, artifact] of [
    ["pack", pack],
    ["report", report],
  ] as const) {
    if (canonicalJson(artifact?.key) !== pinnedKey)
      return refusal(
        releaseCode.keyMismatch,
        subject,
        pinnedKey,
        canonicalJson(artifact?.key) ?? "absent",
      );
  }
  const outputs = input.realms.map((value: unknown) => readRecord(value));
  for (const [index, output] of outputs.entries()) {
    const label = readRecord(output?.label);
    if (
      !output ||
      !label ||
      typeof output.code !== "string" ||
      !output.code.length ||
      !readRecord(output.snippets)
    )
      return refusal(
        releaseCode.invalidInput,
        `realm ${index}`,
        "labeled code and snippets",
        "invalid",
      );
    if (canonicalJson(label.key) !== pinnedKey)
      return refusal(
        releaseCode.keyMismatch,
        String(label.realm),
        pinnedKey,
        canonicalJson(label.key) ?? "absent",
      );
  }
  if (bootAvailability !== availabilityKind.available || pack.boot === undefined)
    return refusal(releaseCode.bootRequired, "boot", "available group", "absent or unavailable");
  const realms = new Map<runtimeRealm, boundRealm>();
  for (const output of outputs) {
    const realm = readRecord(output?.label)?.realm as runtimeRealm;
    if (!runtimeRealms.includes(realm))
      return refusal(releaseCode.unknownRealm, String(realm), "known realm", "unknown");
    if (realms.has(realm))
      return refusal(releaseCode.duplicateRealm, realm, "one realm", "duplicate");
    realms.set(realm, output as unknown as boundRealm);
  }
  for (const realm of runtimeRealms)
    if (!realms.has(realm)) return refusal(releaseCode.missingRealm, realm, "one realm", "absent");
  for (const [realm, output] of realms) {
    if (output.receipt === undefined)
      return refusal(releaseCode.unboundRealm, realm, "bound receipt", "absent");
    if (!availability({ kind: readRecord(output.receipt)?.treasury }))
      return refusal(releaseCode.invalidInput, realm, "receipt availability", "invalid");
  }
  const boot = readRecord(pack.boot);
  const bootIssue = groupIssue(boot, bindingGroupTag.boot, realms);
  if (bootIssue) return refusal(releaseCode.incompleteBoot, ...bootIssue);
  if (boot?.workerLedger !== undefined)
    return refusal(
      releaseCode.incompleteBoot,
      `${bindingGroupTag.boot}.workerLedger`,
      "no ledger",
      "ledger present",
    );
  if (!Array.isArray(boot?.unpackedEvidence) || boot.unpackedEvidence.length)
    return refusal(
      releaseCode.incompleteBoot,
      `${bindingGroupTag.boot}.unpackedEvidence`,
      "empty helper array",
      canonicalJson(boot?.unpackedEvidence) ?? "absent",
    );

  const optional = readRecord(capabilities[capabilityId.treasury]);
  let helpers: readonly unpackedEvidence[] = [];
  let hooks = boot.hooks as bindingHook[];
  if (treasury === availabilityKind.unavailable) {
    if (capabilities[capabilityId.treasury] !== undefined)
      return refusal(
        releaseCode.treasuryUnavailable,
        capabilityId.treasury,
        "no group",
        "group present",
      );
    for (const [realm, { receipt, snippets }] of realms) {
      if (receipt.treasury !== treasury)
        return refusal(
          releaseCode.treasuryUnavailable,
          `${realm}.receipt.treasury`,
          treasury,
          receipt.treasury,
        );
      if (Array.isArray(receipt.helpers) && receipt.helpers.length)
        return refusal(
          releaseCode.treasuryUnavailable,
          `${realm}/${receipt.helpers[0]?.path ?? "receipt.helpers"}`,
          "no helpers",
          "helper row present",
        );
      for (const [id, slot] of slots)
        if (slot.group === capabilityId.treasury && Object.hasOwn(snippets, id))
          return refusal(
            releaseCode.treasuryUnavailable,
            `${realm}/${id}`,
            "no treasury snippet",
            "snippet present",
          );
    }
  } else {
    const treasuryIssue = groupIssue(optional, capabilityId.treasury, realms);
    if (treasuryIssue) return refusal(releaseCode.partialTreasury, ...treasuryIssue);
    if (!optional || !readRecord(optional.workerLedger))
      return refusal(
        releaseCode.partialTreasury,
        `${capabilityId.treasury}.workerLedger`,
        "worker ledger",
        "absent or invalid",
      );
    const issue = helperIssue(optional.unpackedEvidence);
    if (issue) return refusal(releaseCode.partialTreasury, ...issue);
    for (const [realm, { receipt }] of realms)
      if (receipt.treasury !== treasury)
        return refusal(
          releaseCode.partialTreasury,
          `${realm}.receipt.treasury`,
          treasury,
          receipt.treasury,
        );
    helpers = optional.unpackedEvidence as readonly unpackedEvidence[];
    hooks = [...hooks, ...(optional.hooks as bindingHook[])];
  }
  for (const [realm, output] of realms) {
    for (const id of Object.keys(output.snippets)) {
      const slot = slots.find(([known]) => known === id)?.[1];
      if (!slot || slot.operation === bindingOperation.verify)
        return refusal(
          releaseCode.invalidEdit,
          `${realm}/${id}`,
          "write slot",
          "unknown or verify-only",
        );
    }
  }
  for (const [index, hook] of hooks.entries()) {
    if (!validEdit(hook) || hooks.slice(0, index).some((other) => writesConflict(hook, other)))
      return refusal(
        releaseCode.invalidEdit,
        hook.slot,
        "valid independent byte edit",
        "invalid or conflicting",
      );
  }
  helpers = sortHelperInventory(helpers);
  for (const [realm, { receipt }] of realms) {
    if (!Array.isArray(receipt.helpers))
      return refusal(
        releaseCode.helperDrift,
        `${realm}.receipt.helpers`,
        "helper array",
        "absent or invalid",
      );
    if (receipt.helpers.length !== helpers.length) {
      const missing = helpers.find(
        ({ path }) => !receipt.helpers.some((item) => readRecord(item)?.path === path),
      );
      if (missing)
        return refusal(
          releaseCode.helperDrift,
          `${realm}/${missing.path}`,
          canonicalJson(missing),
          "absent helper",
        );
      const extra = receipt.helpers.find(
        (item, index) =>
          !helpers.some(({ path }) => path === readRecord(item)?.path) ||
          receipt.helpers.findIndex((row) => readRecord(row)?.path === readRecord(item)?.path) !==
            index,
      );
      const path = readRecord(extra)?.path;
      return refusal(
        releaseCode.helperDrift,
        typeof path === "string" ? `${realm}/${path}` : `${realm}.receipt.helpers`,
        "only the expected helper rows",
        canonicalJson(extra) ?? "invalid extra helper",
      );
    }
    for (const [index, helper] of helpers.entries()) {
      const observed = canonicalJson(receipt.helpers[index]);
      if (observed !== canonicalJson(helper))
        return refusal(
          releaseCode.helperDrift,
          `${realm}/${helper.path}`,
          canonicalJson(helper),
          observed ?? "absent",
        );
    }
  }
  const digest = createHash("sha256").update(canonicalJson(pack)).digest("hex");
  let versions: Pick<boundRealm["receipt"], "runtimeVersion" | "implementedSdkVersion"> | undefined;
  for (const [realm, { receipt }] of realms)
    if (receipt.packSha256 !== digest)
      return refusal(releaseCode.bindingDrift, realm, digest, String(receipt.packSha256));
  for (const [realm, { receipt }] of realms) {
    const { runtimeVersion, implementedSdkVersion } = receipt;
    if (
      typeof runtimeVersion !== "string" ||
      !runtimeVersion.length ||
      typeof implementedSdkVersion !== "string" ||
      !implementedSdkVersion.length ||
      (versions &&
        (runtimeVersion !== versions.runtimeVersion ||
          implementedSdkVersion !== versions.implementedSdkVersion))
    )
      return refusal(
        releaseCode.versionMismatch,
        realm,
        canonicalJson(versions) ?? "nonempty versions",
        canonicalJson({ runtimeVersion, implementedSdkVersion }),
      );
    versions = { runtimeVersion, implementedSdkVersion };
  }
  if (!versions)
    return refusal(releaseCode.missingRealm, macRolePaths.worker, "bound realms", "absent");
  return {
    kind: resultKind.ok,
    value: { key, treasury, hooks, helpers, realms, ...versions },
    diagnostics: [],
  };
}
