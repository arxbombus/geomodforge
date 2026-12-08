import { asarBasename, pristineRole } from "@geomodforge/contracts";
import type { releaseProfile } from "./release-profile.ts";

import { stagedWorkerName } from "./worker-entry.ts";

export type role = pristineRole;

export function installRoles(profile: releaseProfile, publishing = false): readonly role[] {
  const macRoles: readonly role[] = [
    pristineRole.worker,
    pristineRole.asar,
    pristineRole.plist,
    pristineRole.seal,
    pristineRole.executable,
  ];
  const windowsRoles: readonly role[] = [
    pristineRole.worker,
    pristineRole.asar,
    pristineRole.executable,
  ];
  const roles = profile.bundle ? macRoles : windowsRoles;
  return publishing ? roles : roles.toReversed();
}

export function rolePin(profile: releaseProfile, role: role) {
  switch (role) {
    case pristineRole.worker:
      return profile.looseWorker;
    case pristineRole.plist:
      return profile.bundle?.plist;
    case pristineRole.seal:
      return profile.bundle?.seal;
    default:
      return profile[role];
  }
}

export function artifactNames(profile: releaseProfile, role: role) {
  switch (role) {
    case pristineRole.executable:
      return profile.bundle
        ? (["integrity-carrier", "backup-executable"] as const)
        : (["integrity-carrier.exe", "backup-executable.exe"] as const);
    case pristineRole.asar:
      return [asarBasename, "backup-app.asar"] as const;
    case pristineRole.worker:
      return [stagedWorkerName, "backup-worker.js"] as const;
    case pristineRole.plist:
      return ["info.plist", "backup-info.plist"] as const;
    case pristineRole.seal:
      return ["code-resources", "backup-code-resources"] as const;
  }
}
