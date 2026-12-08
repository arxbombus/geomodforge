import type { rendererRole } from "@geoplanetical-modkit/contracts";
import type { statusRow } from "./generation-wire.js";

export type scope = { profile: string; folder: string; id: string; version: string };
export type roleBytes = ReadonlyMap<rendererRole["role"], Uint8Array>;
export type admittedView = {
  scope: scope;
  roles: roleBytes;
  unavailable: readonly string[];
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
