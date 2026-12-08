import type { diagnostic } from "../diagnostics/diagnostic.js";
import type { gameBuildKey } from "./identity.js";

export type bindingKey = {
  build: gameBuildKey;
  generatorRevision: string;
  bindingSchemaVersion: 1;
};
export type buildAvailability =
  | { kind: "available" }
  | { kind: "unavailable"; diagnostic: diagnostic<`binding/${string}`> };
export type bindingReport = {
  key: bindingKey;
  bootstrap: buildAvailability;
  capabilities: { treasury: buildAvailability };
};
export type bindingPack<Group> = {
  key: bindingKey;
  boot?: Group;
  capabilities: { treasury?: Group };
};
export const runtimeRealms = ["main", "preload", "renderer", "worker"] as const;
export type runtimeRealm = (typeof runtimeRealms)[number];
export type realmOutputLabel = { key: bindingKey; realm: runtimeRealm };
export type releaseIdentity = {
  bindings: bindingKey;
  payloadRevision: string;
  runtimeVersion: string;
  implementedSdkVersion: string;
};
