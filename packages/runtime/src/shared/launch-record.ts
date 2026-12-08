import type { rendererRole } from "@geomodforge/contracts";
import type { statusRow, treasuryAccess } from "./generation-wire.js";

export type scope = { profile: string; folder: string; id: string; version: string };
export type roleBytes = ReadonlyMap<rendererRole["role"], Uint8Array>;
export type admittedView = {
  scope: scope;
  roles: roleBytes;
  unavailable: readonly string[];
  treasury: treasuryAccess;
  baseline: string;
};
export type launchRow = {
  public: statusRow;
  scope?: scope;
  view?: admittedView;
};

export function scopeKey(scope: scope) {
  return JSON.stringify([scope.profile, scope.folder, scope.id, scope.version]);
}
