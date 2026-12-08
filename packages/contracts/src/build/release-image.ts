import type { boundBuildReceipt, releaseIdentity } from "./artifacts.js";
import type {
  bindingHook,
  bindingOperation,
  bindingSide,
  unpackedEvidence,
} from "./binding-mappings.js";
import type { capabilityId } from "./capability-ids.js";
import { pristineRole } from "./identity.js";

export const releaseImageFilename = "geomodforge-release.json" as const;
export const releaseRoleOrder = [
  pristineRole.asar,
  pristineRole.worker,
  pristineRole.executable,
  pristineRole.plist,
  pristineRole.seal,
] as const;

export const releaseCode = {
  reportRequired: "release/report-required",
  invalidInput: "release/invalid-input",
  keyMismatch: "release/key-mismatch",
  bootRequired: "release/boot-required",
  unknownRealm: "release/unknown-realm",
  duplicateRealm: "release/duplicate-realm",
  missingRealm: "release/missing-realm",
  unboundRealm: "release/unbound-realm",
  incompleteBoot: "release/incomplete-boot",
  treasuryUnavailable: "release/treasury-unavailable",
  partialTreasury: "release/partial-treasury",
  invalidEdit: "release/invalid-edit",
  helperDrift: "release/helper-drift",
  bindingDrift: "release/binding-drift",
  versionMismatch: "release/version-mismatch",
} as const;
export type releaseCode = (typeof releaseCode)[keyof typeof releaseCode];

export type releaseGuard = Pick<bindingHook, "id" | "startByte" | "endByte" | "expectedBytes"> &
  (
    | { operation: typeof bindingOperation.verify }
    | { operation: typeof bindingOperation.replace; replacementBytes: string }
    | {
        operation: typeof bindingOperation.insert;
        side: (typeof bindingSide)[keyof typeof bindingSide];
        replacementBytes: string;
      }
  );
export type releaseRoleRecord =
  | {
      role: typeof pristineRole.asar;
      headerSha256: string;
      members: readonly { member: string; guards: readonly releaseGuard[] }[];
    }
  | { role: typeof pristineRole.worker; guards: readonly releaseGuard[] }
  | { role: Exclude<pristineRole, typeof pristineRole.asar | typeof pristineRole.worker> };
export type releaseImage = {
  formatVersion: 1;
  identity: releaseIdentity;
  capabilities: { [capabilityId.treasury]: boundBuildReceipt["treasury"] };
  roles: readonly releaseRoleRecord[];
  helpers: readonly unpackedEvidence[];
};
