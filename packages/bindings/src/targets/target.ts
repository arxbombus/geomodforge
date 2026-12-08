import type {
  bindingHook,
  bindingSlot,
  diagnostic,
  gameBuildKey,
  runtimeRealm,
  unpackedEvidence,
} from "@geoplanetical-modkit/contracts";

export type generationInputs = {
  build: gameBuildKey;
  asarHeaderSha256: string;
  bundleRoot: string;
};
export type bindingCode = `binding/${string}`;
export type observation = {
  members: ReadonlyMap<string, Buffer>;
  helpers: readonly unpackedEvidence[];
  helperFindings: readonly diagnostic<bindingCode>[];
};
export type selector = {
  id: bindingSlot;
  realm: runtimeRealm;
  source: bindingHook["source"];
  literal: string;
  context?: string;
  symbol?: string;
} & ({ operation: "insert"; side: "before" | "after" } | { operation: "verify" | "replace" });

export type bindingTarget = {
  build: gameBuildKey;
  header: string;
  boot: readonly selector[];
  treasury: readonly selector[];
};

export type targetReader = (bundle: string, target: bindingTarget) => Promise<observation>;
