import type { qualificationIdentity } from "@geomodforge/contracts";
import {
  ipcOperation,
  rendererProtocol,
  rendererRoleRows,
  treasuryAvailability,
} from "@geomodforge/contracts";

export { ipcOperation };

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

export const rowStatus = {
  approvalRequired: "approval-required",
  admitted: "admitted",
  refused: "refused",
} as const;
export type rowStatus = (typeof rowStatus)[keyof typeof rowStatus];
export type statusRow = {
  handle: string;
  id: string;
  version: string;
  rowKey: string | null;
  status: rowStatus;
};
export const treasuryAccess = {
  notDeclared: treasuryAvailability.notDeclared,
  unavailableOnBuild: treasuryAvailability.unavailableOnBuild,
  granted: "granted",
} as const;
export type treasuryAccess = (typeof treasuryAccess)[keyof typeof treasuryAccess];
export type roleView = {
  handle: string;
  revision: number;
  pairing: string | null;
  script: string;
  style?: string;
  qualification?: qualificationIdentity;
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
  [ipcOperation.list]: { args: []; reply: readonly statusRow[] };
  [ipcOperation.view]: { args: [handle: string]; reply: roleView | null };
  [ipcOperation.subscribe]: { args: [handle: string]; reply: string };
  [ipcOperation.unsubscribe]: { args: [subscription: string]; reply: boolean };
  [ipcOperation.approve]: { args: [handle: string]; reply: boolean };
  [ipcOperation.withdraw]: { args: [handle: string]; reply: boolean };
  [ipcOperation.pair]: { args: [handle: string]; reply: boolean };
  [ipcOperation.detach]: { args: [handle: string]; reply: boolean };
  [ipcOperation.claim]: { args: candidate; reply: boolean };
  [ipcOperation.retry]: { args: candidate; reply: roleView | null };
  [ipcOperation.mount]: {
    args: [...candidate, result: (typeof mountResult)[keyof typeof mountResult]];
    reply: boolean;
  };
};
export type operation = keyof operations;
export const operationNames = Object.values(ipcOperation);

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
  const prefix = rendererProtocol.prefix;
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
    roleUrl(value.script, rendererRoleRows.script.suffix) &&
    (value.qualification === undefined ||
      (record(value.qualification) &&
        typeof value.qualification.owner === "string" &&
        typeof value.qualification.sha256 === "string" &&
        /^[a-f0-9]{64}$/.test(value.qualification.sha256) &&
        revision(value.qualification.bytes))) &&
    (value.style === undefined || roleUrl(value.style, rendererRoleRows.style.suffix)) &&
    (value.treasury === treasuryAccess.notDeclared ||
      value.treasury === treasuryAccess.unavailableOnBuild ||
      value.treasury === treasuryAccess.granted) &&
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
    (typeof value.rowKey === "string" ||
      (value.rowKey === null && value.status === rowStatus.refused)) &&
    (value.status === rowStatus.approvalRequired ||
      value.status === rowStatus.admitted ||
      value.status === rowStatus.refused)
  );
}

export function checkArgs<Name extends operation>(
  name: Name,
  args: unknown[],
): args is operations[Name]["args"] {
  if (name === ipcOperation.list) return args.length === 0;
  if (name === ipcOperation.claim || name === ipcOperation.retry || name === ipcOperation.mount)
    return (
      args.length === (name === ipcOperation.mount ? 5 : 4) &&
      token(args[0]) &&
      (args[1] === null || token(args[1])) &&
      revision(args[2]) &&
      roleUrl(args[3], rendererRoleRows.script.suffix) &&
      (name !== ipcOperation.mount ||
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
    case ipcOperation.list:
      return Array.isArray(value) && value.every(status);
    case ipcOperation.retry:
    case ipcOperation.view:
      return value === null || view(value);
    case ipcOperation.subscribe:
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
export const noticeChannel = `${channel}notice`;
export type hostBridge = {
  [Name in Exclude<operation, typeof ipcOperation.subscribe | typeof ipcOperation.unsubscribe>]: (
    ...args: operations[Name]["args"]
  ) => Promise<operations[Name]["reply"]>;
} & {
  [ipcOperation.subscribe](
    handle: string,
    receive: (notice: generationNotice) => void,
  ): Promise<() => void>;
};

export const pageEvent = { hide: "pagehide", error: "error", abort: "abort" } as const;
