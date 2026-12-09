import type { runtimeRealm } from "./artifacts.js";
import type { byteFingerprint } from "./identity.js";

export const bindingSlot = {
  mainScheme: "main-scheme",
  mainDiagnosticProfile: "main-diagnostic-profile",
  mainGameWindow: "main-game-window",
  mainModSnapshot: "main-mod-snapshot",
  mainWorkerScripts: "main-worker-scripts",
  preloadDesktop: "preload-desktop",
  preloadWorkerPort: "preload-worker-port",
  rendererShell: "renderer-shell",
  rendererManager: "renderer-manager",
  rendererManagerClose: "renderer-manager-close",
  rendererManagerOutlet: "renderer-manager-outlet",
  rendererManagerAtelier: "renderer-manager-atelier",
  mainPresentation: "main-presentation",
  rendererSession: "renderer-session",
  rendererNativeCalls: "renderer-native-calls",
  rendererPromotion: "renderer-promotion",
  workerCampaignBoot: "worker-campaign-boot",
  workerEvaluation: "worker-evaluation",
  workerEnrollment: "worker-enrollment",
  workerApi: "worker-api",
  workerCommand: "worker-command",
  workerPlayer: "worker-player",
  workerCash: "worker-cash",
  workerGrid: "worker-grid",
  workerCredit: "worker-credit",
  workerDebit: "worker-debit",
  workerRules: "worker-rules",
  workerDayDispatch: "worker-day-dispatch",
  workerNotice: "worker-notice",
  modProtocol: "mod-protocol",
  scriptCsp: "script-csp",
  styleCsp: "style-csp",
  workerEntry: "worker-entry",
  workerRegistration: "worker-registration",
  workerStatus: "worker-status",
  mainScannerRead: "main-scanner-read",
  mainScannerSource: "main-scanner-source",
  workerEnrollmentData: "worker-enrollment-data",
  workerCommandInvoke: "worker-command-invoke",
  workerSovereign: "worker-sovereign",
  workerAccount: "worker-account",
  workerBudgetAccount: "worker-budget-account",
  workerFunding: "worker-funding",
  workerFromUnits: "worker-from-units",
  workerBounds: "worker-bounds",
} as const;
export type bindingSlot = (typeof bindingSlot)[keyof typeof bindingSlot];

export type bindingHook = {
  id: bindingSlot;
  slot: bindingSlot;
  source: { kind: typeof bindingSource.packed | typeof bindingSource.looseWorker; path: string };
  startByte: number;
  endByte: number;
  expectedBytes: string;
} & (
  | {
      operation: typeof bindingOperation.insert;
      side: typeof bindingSide.before | typeof bindingSide.after;
    }
  | { operation: typeof bindingOperation.verify | typeof bindingOperation.replace }
);

export type unpackedEvidence = { path: string; fingerprint: byteFingerprint };

export type workerLedgerMapping = {
  slots: Readonly<
    Record<
      | "currentPlayer"
      | "sovereignAccounts"
      | "lookupAccount"
      | "revenueAccount"
      | "cashBalance"
      | "fundingBalance"
      | "toUnits"
      | "fromUnits"
      | "withinBounds"
      | "postCredit",
      bindingSlot
    >
  >;
  fields: {
    player: Readonly<Record<"key", string>>;
    sovereign: Readonly<Record<"id" | "cashAccountId" | "fundingNeedLiabilityAccountId", string>>;
    account: Readonly<
      Record<
        | "id"
        | "closed"
        | "normal"
        | "ownerType"
        | "ownerId"
        | "countryKey"
        | "currencyCode"
        | "kind"
        | "balanceBn",
        string
      >
    >;
    simulation: Readonly<
      Record<"finance" | "sequence" | "campaignIntegrity" | "usedCheatIds", string>
    >;
    posting: Readonly<Record<"kind" | "purposeId" | "refs", string>>;
    receipt: Readonly<Record<"ok" | "amountBn" | "transaction", string>>;
    transaction: Readonly<Record<"id" | "sequence" | "kind" | "refs" | "entries", string>>;
    refs: Readonly<Record<"countryKey" | "purposeId" | "modId" | "requestId", string>>;
    entry: Readonly<Record<"accountId" | "debitBn" | "creditBn", string>>;
  };
  values: Readonly<
    Record<
      | "cash"
      | "revenue"
      | "funding"
      | "debit"
      | "credit"
      | "owner"
      | "budgetKind"
      | "membershipPrefix",
      string
    >
  >;
};

export type bindingGroup = {
  workerLedger?: workerLedgerMapping;
  hooks: readonly bindingHook[];
  symbolSlots: Readonly<Partial<Record<runtimeRealm, Partial<Record<bindingSlot, string>>>>>;
  unpackedEvidence: readonly unpackedEvidence[];
};

export const bindingOperation = {
  insert: "insert",
  verify: "verify",
  replace: "replace",
} as const;

export const bindingSide = {
  before: "before",
  after: "after",
} as const;

export const bindingSource = {
  packed: "packed",
  looseWorker: "loose-worker",
} as const;

export const bindingCode = {
  targetMismatch: "binding/target-mismatch",
  sourceUnreadable: "binding/source-unreadable",
  coreDrift: "binding/core-drift",
  readerDisagreement: "binding/reader-disagreement",
  helperMismatch: "binding/helper-mismatch",
  anchorAmbiguous: "binding/anchor-ambiguous",
  anchorMissing: "binding/anchor-missing",
  scopeMismatch: "binding/scope-mismatch",
  duplicateSlot: "binding/duplicate-slot",
  writeConflict: "binding/write-conflict",
} as const;
