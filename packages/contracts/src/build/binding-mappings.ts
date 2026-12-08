import type { runtimeRealm } from "./artifacts.js";
import type { byteFingerprint } from "./identity.js";

export type bindingSlot =
  | "main-scheme"
  | "main-game-window"
  | "main-mod-snapshot"
  | "main-worker-scripts"
  | "preload-desktop"
  | "preload-worker-port"
  | "renderer-shell"
  | "renderer-manager"
  | "renderer-manager-close"
  | "renderer-manager-outlet"
  | "renderer-manager-atelier"
  | "main-presentation"
  | "renderer-session"
  | "renderer-native-calls"
  | "renderer-promotion"
  | "worker-campaign-boot"
  | "worker-enrollment"
  | "worker-api"
  | "worker-command"
  | "worker-player"
  | "worker-cash"
  | "worker-grid"
  | "worker-credit"
  | "worker-debit"
  | "worker-rules"
  | "worker-day-dispatch"
  | "worker-notice"
  | "mod-protocol"
  | "script-csp"
  | "style-csp"
  | "worker-entry"
  | "worker-registration"
  | "worker-status"
  | "main-scanner-read"
  | "main-scanner-source"
  | "worker-enrollment-data"
  | "worker-command-invoke"
  | "worker-sovereign"
  | "worker-account"
  | "worker-budget-account"
  | "worker-funding"
  | "worker-from-units"
  | "worker-bounds";

export type bindingHook = {
  id: bindingSlot;
  slot: bindingSlot;
  source: { kind: "packed" | "loose-worker"; path: string };
  startByte: number;
  endByte: number;
  expectedBytes: string;
} & ({ operation: "insert"; side: "before" | "after" } | { operation: "verify" | "replace" });

export type unpackedEvidence = { path: string; fingerprint: byteFingerprint };

export type bindingGroup = {
  hooks: readonly bindingHook[];
  symbolSlots: Readonly<Partial<Record<runtimeRealm, Partial<Record<bindingSlot, string>>>>>;
  unpackedEvidence: readonly unpackedEvidence[];
};
