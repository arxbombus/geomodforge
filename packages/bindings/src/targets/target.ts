import type {
  bindingHook,
  bindingOperation,
  bindingSide,
  bindingSlot,
  diagnostic,
  gameBuildKey,
  runtimeRealm,
  unpackedEvidence,
  workerLedgerMapping,
} from "@geomodforge/contracts";
import { bindingSlotLayout } from "@geomodforge/contracts";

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
} & (
  | {
      operation: typeof bindingOperation.insert;
      side: typeof bindingSide.before | typeof bindingSide.after;
    }
  | { operation: typeof bindingOperation.verify | typeof bindingOperation.replace }
);

export type bindingTarget = {
  build: gameBuildKey;
  header: string;
  boot: readonly selector[];
  treasury: readonly selector[];
  workerLedger: workerLedgerMapping;
};

export type targetReader = (bundle: string, target: bindingTarget) => Promise<observation>;

export function selectorFor(
  id: bindingSlot,
  native: Pick<selector, "literal" | "context" | "symbol">,
): selector {
  const { group: _group, ...layout } = bindingSlotLayout[id];
  return { id, ...layout, ...native };
}
