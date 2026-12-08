import { readRecord } from "../read-record.js";
import type { modSessionKey } from "./identity.js";

export const treasuryCommand = {
  read: "geomodforge_treasury_read",
  credit: "geomodforge_treasury_credit",
} as const;
export const treasuryOperation = { read: "read", credit: "credit" } as const;
export const treasuryIssuedOptions = {
  [treasuryOperation.read]: { rules: false },
  [treasuryOperation.credit]: { rules: true },
} as const;

export const treasuryAccount = {
  normal: { debit: "debit", credit: "credit" },
  ownerType: { sovereign: "sovereign" },
  kind: { cash: "cash", revenue: "revenue", funding: "funding" },
} as const;
export type treasuryAccount = {
  [Key in keyof typeof treasuryAccount]: (typeof treasuryAccount)[Key][keyof (typeof treasuryAccount)[Key]];
};

export const treasuryFacet = "geomodforgeTreasury" as const;

export const treasuryOutcome = {
  ok: "ok",
  issue: "issue",
  unavailable: "unavailable",
  sessionEnded: "session-ended",
  readFailed: "read-failed",
  invalidAmount: "invalid-amount",
  creditRejected: "credit-rejected",
  outcomeUnknown: "outcome-unknown",
} as const;

type outcome<T, R> =
  | { kind: typeof treasuryOutcome.ok; value: T }
  | { kind: typeof treasuryOutcome.issue; reason: R };
const commonReasons = [treasuryOutcome.unavailable, treasuryOutcome.sessionEnded] as const;
type commonReason = (typeof commonReasons)[number];

function isCommonReason(value: unknown): value is commonReason {
  return commonReasons.some((reason) => reason === value);
}
export type readOutcome = outcome<
  { balanceBn: number },
  commonReason | typeof treasuryOutcome.readFailed
>;
export type creditOutcome = outcome<
  { beforeBn: number; afterBn: number },
  | commonReason
  | typeof treasuryOutcome.invalidAmount
  | typeof treasuryOutcome.creditRejected
  | typeof treasuryOutcome.outcomeUnknown
>;
type envelope = { owner: modSessionKey; requestId: string };
export type treasuryRequest = envelope &
  (
    | { operation: typeof treasuryOperation.read }
    | { operation: typeof treasuryOperation.credit; amountBn: number }
  );
export type treasuryReply = envelope &
  (
    | { operation: typeof treasuryOperation.read; outcome: readOutcome }
    | { operation: typeof treasuryOperation.credit; outcome: creditOutcome }
  );

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function decodeEnvelope(record: Record<string, unknown>): envelope | undefined {
  const owner = readRecord(record.owner);
  const campaign = readRecord(owner?.campaign);
  if (
    !nonempty(record.requestId) ||
    !owner ||
    !nonempty(owner.modId) ||
    !campaign ||
    !nonempty(campaign.connectionId) ||
    !nonempty(campaign.sessionId) ||
    typeof campaign.sessionEpoch !== "number" ||
    !Number.isSafeInteger(campaign.sessionEpoch) ||
    campaign.sessionEpoch < 0
  )
    return undefined;
  const { connectionId, sessionId, sessionEpoch } = campaign;
  return {
    requestId: record.requestId,
    owner: { modId: owner.modId, campaign: { connectionId, sessionId, sessionEpoch } },
  };
}

export function decodeTreasuryRequest(input: unknown): treasuryRequest | undefined {
  const record = readRecord(input);
  if (!record || "outcome" in record) return undefined;
  const base = decodeEnvelope(record);
  if (!base) return undefined;
  if (record.operation === treasuryOperation.read && !("amountBn" in record))
    return { ...base, operation: treasuryOperation.read };
  if (record.operation === treasuryOperation.credit && finite(record.amountBn))
    return { ...base, operation: treasuryOperation.credit, amountBn: record.amountBn };
  return undefined;
}

export function decodeTreasuryReply(input: unknown): treasuryReply | undefined {
  const record = readRecord(input);
  if (!record || "amountBn" in record) return undefined;
  const base = decodeEnvelope(record);
  const outcome = readRecord(record.outcome);
  if (!base || !outcome) return undefined;
  const { operation } = record;
  if (outcome.kind === treasuryOutcome.issue && !("value" in outcome)) {
    const { reason } = outcome;
    if (
      operation === treasuryOperation.read &&
      (isCommonReason(reason) || reason === treasuryOutcome.readFailed)
    ) {
      return { ...base, operation, outcome: { kind: treasuryOutcome.issue, reason } };
    }
    if (
      operation === treasuryOperation.credit &&
      (isCommonReason(reason) ||
        reason === treasuryOutcome.invalidAmount ||
        reason === treasuryOutcome.creditRejected ||
        reason === treasuryOutcome.outcomeUnknown)
    ) {
      return { ...base, operation, outcome: { kind: treasuryOutcome.issue, reason } };
    }
  }
  if (outcome.kind !== treasuryOutcome.ok || "reason" in outcome) return undefined;
  const value = readRecord(outcome.value);
  if (!value) return undefined;
  if (
    operation === treasuryOperation.read &&
    finite(value.balanceBn) &&
    !("beforeBn" in value || "afterBn" in value)
  ) {
    return {
      ...base,
      operation,
      outcome: { kind: treasuryOutcome.ok, value: { balanceBn: value.balanceBn } },
    };
  }
  if (
    operation === treasuryOperation.credit &&
    finite(value.beforeBn) &&
    finite(value.afterBn) &&
    !("balanceBn" in value)
  ) {
    return {
      ...base,
      operation,
      outcome: {
        kind: treasuryOutcome.ok,
        value: { beforeBn: value.beforeBn, afterBn: value.afterBn },
      },
    };
  }
  return undefined;
}

export const treasuryAvailability = {
  available: "available",
  notDeclared: "not-declared",
  unavailableOnBuild: "unavailable-on-build",
  noActiveCampaign: "no-active-campaign",
} as const;
