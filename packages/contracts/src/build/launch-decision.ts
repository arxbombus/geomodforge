import type { realmId } from "./artifacts.js";

export const electronWindowEvent = {
  navigate: "did-navigate",
  processGone: "render-process-gone",
  destroyed: "destroyed",
  consoleMessage: "console-message",
  devToolsOpened: "devtools-opened",
} as const;

export const launchCarrier = {
  environment: "GEOMODFORGE_LAUNCH_DECISION",
  qualificationLogs: "GEOMODFORGE_QUALIFICATION_LOGS",
  channel: "geomodforge:launch-decision",
  bridge: "__geomodforgeLaunchDecision",
  diagnostic: "[geomodforge.launch]",
} as const;

export const frameworkConsent = {
  store: "geomodforge-renderer-approvals.json",
  approve: "Approve Geo ModForge page",
  withdraw: "Withdraw Geo ModForge page approval",
  cancel: "Cancel",
  confirm: "Confirm",
} as const;

export const qualificationSignal = {
  tag: "[geomodforge.qualification]",
  rendererReadiness: "renderer-evaluator-log-ready",
  rendererLog: "qualification-renderer.jsonl",
  admission: "admission",
  supply: "worker-supply",
  mount: "mount-applied",
  devTools: "devtools-state",
  evaluation: "evaluation",
  registration: "registration",
} as const;

export type qualificationIdentity = { owner: string; sha256: string; bytes: number };

export type qualificationSignal =
  | {
      kind: typeof qualificationSignal.admission;
      rows: readonly {
        id: string;
        version: string;
        approvalRequired: boolean;
        admitted: boolean;
      }[];
    }
  | {
      kind: typeof qualificationSignal.supply;
      connectionId: string | null;
      owners: readonly string[];
    }
  | (qualificationIdentity & {
      kind: typeof qualificationSignal.evaluation | typeof qualificationSignal.registration;
      realm: typeof realmId.renderer | typeof realmId.worker;
      registrations: readonly string[];
    })
  | { kind: typeof qualificationSignal.devTools; open: boolean }
  | {
      kind: typeof qualificationSignal.mount;
      owner: string;
      revision: number;
      paired: boolean;
      roles: readonly { path: string; bytes: number; sha256: string }[];
    };

export const qualificationObservation = {
  live: "live",
  syntheticFrame: "synthetic-frame-authorization",
} as const;

export const qualificationFixture = {
  tag: "[geomodforge-qualification-fixture]",
  log: "fixture.jsonl",
  stimulus: "geomodforge-qualification-stimulus",
  mounted: "mounted",
  retired: "retired",
  response: "stimulus-response",
  counter: "counter",
  counterLabel: "Counter",
  read: "Read treasury",
  credit: "Credit one billion",
  panelClass: "qualification-panel",
  reply: "output",
  primary: "example-qualification-panel",
  secondary: "example-qualification-second-owner",
} as const;
