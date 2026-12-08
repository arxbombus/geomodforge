export type rowStatus = "approval-required" | "admitted" | "refused";
export type statusRow = {
  handle: string;
  id: string;
  version: string;
  rowKey: string | null;
  status: rowStatus;
};
export type roleView = {
  handle: string;
  revision: number;
  pairing: string | null;
  script: string;
  style?: string;
  unavailable: readonly string[];
};
export type generationNotice = { handle: string; view: roleView | null };

export type operations = {
  list: { args: []; reply: readonly statusRow[] };
  view: { args: [handle: string]; reply: roleView | null };
  subscribe: { args: [handle: string]; reply: string };
  unsubscribe: { args: [subscription: string]; reply: boolean };
  approve: { args: [handle: string]; reply: boolean };
  withdraw: { args: [handle: string]; reply: boolean };
  pair: { args: [handle: string]; reply: boolean };
  detach: { args: [handle: string]; reply: boolean };
  mount: {
    args: [
      handle: string,
      pairing: string | null,
      revision: number,
      script: string,
      mounted: boolean,
    ];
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
  if (name === "mount")
    return (
      args.length === 5 &&
      token(args[0]) &&
      (args[1] === null || token(args[1])) &&
      revision(args[2]) &&
      roleUrl(args[3], "/ui.js") &&
      typeof args[4] === "boolean"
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
    (value.notice.view === null ||
      (view(value.notice.view) && value.notice.view.handle === value.notice.handle))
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
