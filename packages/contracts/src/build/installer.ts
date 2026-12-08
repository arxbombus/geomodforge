export const installerCommand = {
  install: "install",
  status: "status",
  restore: "restore",
} as const;
export const installerFlag = {
  bundle: "bundle-path",
  manifest: "manifest-path",
  image: "image-path",
} as const;
export const macBundleName = "Geoplanetical.app";
export const transactionPrefix = ".geomodforge-transaction-";

export function isBackupComponent(name: string) {
  return name.toLowerCase().endsWith("_backup");
}

export const specimenRootEnvironment = "GEOMODFORGE_SPECIMEN_ROOT";

export const qualificationRefusal = {
  unsupported: "unsupported-identity",
  fingerprint: "fingerprint-mismatch",
  integrity: "integrity-mismatch",
  missing: "missing-input",
  malformed: "malformed-input",
  unreadable: "unreadable-input",
  changed: "input-changed",
} as const;

export const installerDiagnostic = {
  unsupported: "installer/unsupported-platform",
  identity: "installer/unsupported-identity",
  integrity: "installer/integrity-mismatch",
  malformed: "installer/malformed-input",
  conflict: "installer/conflicting-records",
  inspection: "installer/inspection-failed",
  fingerprint: "installer/fingerprint-mismatch",
  process: "installer/game-state-unknown",
  missing: "installer/missing-input",
  changed: "installer/input-changed",
  mutation: "installer/mutation-refused",
  cleanup: "installer/cleanup-failed",
} as const;

export const installerTargetClass = {
  pristine: "pristine",
  installed: "installed",
  marker: "marker-era",
  overwritten: "overwritten",
  unknown: "unknown",
} as const;

export const installerGameState = {
  running: "running",
  stopped: "stopped",
  unknown: "unknown",
} as const;
