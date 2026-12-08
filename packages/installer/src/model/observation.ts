import type { byteFingerprint } from "@geomodforge/contracts";

export type targetInput = { bundlePath: string; manifestPath: string };

export {
  installerGameState as gameState,
  installerTargetClass as targetClass,
} from "@geomodforge/contracts";

export const backupState = {
  absent: "absent",
  valid: "valid",
  invalid: "invalid",
  unreadable: "unreadable",
} as const;

export const transactionPhase = {
  absent: "absent",
  prepared: "prepared",
  committed: "committed",
  restoring: "restoring",
  recovered: "recovered",
} as const;

export type observedRole = byteFingerprint & { mode: number };

export type selectedFile = {
  path: string;
  dev: bigint;
  ino: bigint;
  size: bigint;
  mode: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
};

export type stagedFile = observedRole & { path: string };
