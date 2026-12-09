import type { diagnostic } from "../diagnostics/diagnostic.js";
import type { bindingSlot, unpackedEvidence } from "./binding-mappings.js";
import { capabilityId } from "./capability-ids.js";
import type { gameBuildKey } from "./identity.js";

export type bindingKey = {
  build: gameBuildKey;
  generatorRevision: string;
  bindingSchemaVersion: 1;
};
export type buildAvailability =
  | { kind: typeof availabilityKind.available }
  | { kind: typeof availabilityKind.unavailable; diagnostic: diagnostic<`binding/${string}`> };
export type bindingReport = {
  key: bindingKey;
  bootstrap: buildAvailability;
  capabilities: { [capabilityId.treasury]: buildAvailability };
};
export type bindingPack<Group> = {
  key: bindingKey;
  boot?: Group;
  capabilities: { [capabilityId.treasury]?: Group };
};
export const realmId = {
  main: "main",
  preload: "preload",
  renderer: "renderer",
  worker: "worker",
} as const;
export const runtimeRealms = Object.values(realmId);
export type runtimeRealm = (typeof runtimeRealms)[number];
export type realmOutputLabel = { key: bindingKey; realm: runtimeRealm };
export type releaseIdentity = {
  bindings: bindingKey;
  payloadRevision: string;
  runtimeVersion: string;
  implementedSdkVersion: string;
};

export const mainApi = {
  start: "start",
  label: "label",
  committedJournal: "committedJournal",
  nativeConsent: "nativeConsent",
  pairingFeed: "pairingFeed",
  bindWindow: "bindWindow",
  ordinaryScripts: "ordinaryScripts",
} as const;
export type mainApi = (typeof mainApi)[keyof typeof mainApi];
export const mainLaunchApi = {
  resources: "resources",
  supply: "supply",
  ordinary: "ordinary",
} as const;
export type mainLaunchApi = (typeof mainLaunchApi)[keyof typeof mainLaunchApi];
export const mainHookApi = {
  activate: "activate",
  fallback: "fallback",
  resources: mainLaunchApi.resources,
  bind: "bind",
  supply: mainLaunchApi.supply,
} as const;
export type mainHookApi = (typeof mainHookApi)[keyof typeof mainHookApi];
export const mainResponseApi = { bytes: "bytes", headers: "headers" } as const;
export type mainResponseApi = (typeof mainResponseApi)[keyof typeof mainResponseApi];
export const preloadApi = {
  install: "install",
} as const;
export type preloadApi = (typeof preloadApi)[keyof typeof preloadApi];
export const rendererApi = {
  connect: "connect",
  manager: "manager",
  promote: "promote",
} as const;
export type rendererApi = (typeof rendererApi)[keyof typeof rendererApi];
export const rendererManagerApi = {
  render: "render",
  close: "close",
} as const;
export type rendererManagerApi = (typeof rendererManagerApi)[keyof typeof rendererManagerApi];
export const workerApi = {
  evaluate: "evaluate",
  register: "register",
  launch: "launch",
  boot: "boot",
  enroll: "enroll",
  treasuryApi: "treasuryApi",
  preflight: "preflight",
  invoke: "invoke",
  status: "status",
} as const;
export type workerApi = (typeof workerApi)[keyof typeof workerApi];
export const workerPreflightApi = { reply: "reply", call: "call" } as const;
export type workerPreflightApi = (typeof workerPreflightApi)[keyof typeof workerPreflightApi];
export const runtimeGlobalPrefix = "__geomodforge_" as const;
export const runtimeBuildDefine = "runtimeBuildKey" as const;
export const gamePageGlobal = "__geomodforgeGamePage" as const;
export const workerBootSuffix = "Boot" as const;

export const bindingArtifact = {
  pack: "binding-pack.json",
  report: "binding-report.json",
  realmScript: ".iife.js",
  realmData: ".json",
} as const;

export const availabilityKind = {
  available: "available",
  unavailable: "unavailable",
} as const;

export const bindingGroupTag = {
  boot: "boot",
} as const;

export type boundBuildReceipt = {
  packSha256: string;
  treasury: (typeof availabilityKind)[keyof typeof availabilityKind];
  runtimeVersion: string;
  implementedSdkVersion: string;
  helpers: readonly unpackedEvidence[];
};

export function sortHelperInventory(helpers: readonly unpackedEvidence[]): unpackedEvidence[] {
  return [...helpers].sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
}

export type realmBuildOutput = {
  label: realmOutputLabel;
  code: string;
  snippets: Partial<Record<bindingSlot, string>>;
  receipt?: boundBuildReceipt;
};

export const qualificationRunnerOption = {
  noCss: "--no-css",
  secondOwner: "--second-owner",
} as const;
