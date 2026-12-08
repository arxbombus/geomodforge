export const generationEvent = {
  publication: "publication",
  detached: "detached",
  withdrawn: "withdrawn",
} as const;

export const mountResult = {
  applied: "applied",
  stageRejected: "stage-rejected",
  mountFailed: "mount-failed",
} as const;

export type rowStatus = "approval-required" | "admitted" | "refused";
export type statusRow = {
  handle: string;
  id: string;
  version: string;
  rowKey: string | null;
  status: rowStatus;
};
export type treasuryAccess = "not-declared" | "unavailable-on-build" | "granted";
export type roleView = {
  handle: string;
  revision: number;
  pairing: string | null;
  script: string;
  style?: string;
  unavailable: readonly string[];
  treasury: treasuryAccess;
};
export type generationNotice =
  | { handle: string; kind: typeof generationEvent.publication; view: roleView }
  | {
      handle: string;
      kind: typeof generationEvent.detached | typeof generationEvent.withdrawn;
      view: null;
    };

type candidate = [handle: string, pairing: string | null, revision: number, script: string];

export type operations = {
  list: { args: []; reply: readonly statusRow[] };
  view: { args: [handle: string]; reply: roleView | null };
  subscribe: { args: [handle: string]; reply: string };
  unsubscribe: { args: [subscription: string]; reply: boolean };
  approve: { args: [handle: string]; reply: boolean };
  withdraw: { args: [handle: string]; reply: boolean };
  pair: { args: [handle: string]; reply: boolean };
  detach: { args: [handle: string]; reply: boolean };
  claim: { args: candidate; reply: boolean };
  retry: { args: candidate; reply: roleView | null };
  mount: {
    args: [...candidate, result: (typeof mountResult)[keyof typeof mountResult]];
    reply: boolean;
  };
};
export type operation = keyof operations;
export const operationNames = [
  "list",
  "view",
  "subscribe",
  "unsubscribe",
  "approve",
  "withdraw",
  "pair",
  "detach",
  "claim",
  "retry",
  "mount",
] as const satisfies readonly operation[];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function token(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9-]+$/.test(value);
}

function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function roleUrl(value: unknown, path: string): boolean {
  if (typeof value !== "string") return false;
  const prefix = "geomodforge://ui/";
  return (
    value.startsWith(prefix) &&
    value.endsWith(path) &&
    token(value.slice(prefix.length, -path.length))
  );
}

function view(value: unknown): value is roleView {
  return (
    record(value) &&
    token(value.handle) &&
    revision(value.revision) &&
    (value.pairing === null || token(value.pairing)) &&
    roleUrl(value.script, "/ui.js") &&
    (value.style === undefined || roleUrl(value.style, "/styles.css")) &&
    (value.treasury === "not-declared" ||
      value.treasury === "unavailable-on-build" ||
      value.treasury === "granted") &&
    Array.isArray(value.unavailable) &&
    value.unavailable.every((cap) => typeof cap === "string")
  );
}

function status(value: unknown): value is statusRow {
  return (
    record(value) &&
    token(value.handle) &&
    typeof value.id === "string" &&
    typeof value.version === "string" &&
    (typeof value.rowKey === "string" || (value.rowKey === null && value.status === "refused")) &&
    (value.status === "approval-required" ||
      value.status === "admitted" ||
      value.status === "refused")
  );
}

export function checkArgs<Name extends operation>(
  name: Name,
  args: unknown[],
): args is operations[Name]["args"] {
  if (name === "list") return args.length === 0;
  if (name === "claim" || name === "retry" || name === "mount")
    return (
      args.length === (name === "mount" ? 5 : 4) &&
      token(args[0]) &&
      (args[1] === null || token(args[1])) &&
      revision(args[2]) &&
      roleUrl(args[3], "/ui.js") &&
      (name !== "mount" ||
        args[4] === mountResult.applied ||
        args[4] === mountResult.stageRejected ||
        args[4] === mountResult.mountFailed)
    );
  return args.length === 1 && token(args[0]);
}

export function checkReply<Name extends operation>(
  name: Name,
  value: unknown,
): value is operations[Name]["reply"] {
  switch (name) {
    case "list":
      return Array.isArray(value) && value.every(status);
    case "retry":
    case "view":
      return value === null || view(value);
    case "subscribe":
      return token(value);
    default:
      return typeof value === "boolean";
  }
}

export function checkNotice(
  value: unknown,
): value is { subscription: string; notice: generationNotice } {
  return (
    record(value) &&
    token(value.subscription) &&
    record(value.notice) &&
    token(value.notice.handle) &&
    ((value.notice.kind === generationEvent.publication &&
      view(value.notice.view) &&
      value.notice.view.handle === value.notice.handle) ||
      ((value.notice.kind === generationEvent.detached ||
        value.notice.kind === generationEvent.withdrawn) &&
        value.notice.view === null))
  );
}

export const channel = "geomodforge:runtime:";
export type hostBridge = {
  [Name in Exclude<operation, "subscribe" | "unsubscribe">]: (
    ...args: operations[Name]["args"]
  ) => Promise<operations[Name]["reply"]>;
} & {
  subscribe(handle: string, receive: (notice: generationNotice) => void): Promise<() => void>;
};
