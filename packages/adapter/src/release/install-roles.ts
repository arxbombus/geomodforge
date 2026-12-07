import type { releaseProfile } from "./release-profile.ts";

export type role = "executable" | "asar" | "worker" | "plist" | "seal";

export function installRoles(profile: releaseProfile, publishing = false): readonly role[] {
  const macRoles: readonly role[] = ["worker", "asar", "plist", "seal", "executable"];
  const windowsRoles: readonly role[] = ["worker", "asar", "executable"];
  const roles = profile.bundle ? macRoles : windowsRoles;
  return publishing ? roles : roles.toReversed();
}

export function rolePin(profile: releaseProfile, role: role) {
  switch (role) {
    case "worker":
      return profile.looseWorker;
    case "plist":
      return profile.bundle?.plist;
    case "seal":
      return profile.bundle?.seal;
    default:
      return profile[role];
  }
}

export function artifactNames(profile: releaseProfile, role: role) {
  switch (role) {
    case "executable":
      return profile.bundle
        ? (["integrity-carrier", "backup-executable"] as const)
        : (["integrity-carrier.exe", "backup-executable.exe"] as const);
    case "asar":
      return ["app.asar", "backup-app.asar"] as const;
    case "worker":
      return ["simulation-worker.bundle.js", "backup-worker.js"] as const;
    case "plist":
      return ["info.plist", "backup-info.plist"] as const;
    case "seal":
      return ["code-resources", "backup-code-resources"] as const;
  }
}
