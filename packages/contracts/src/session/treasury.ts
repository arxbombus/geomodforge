import { readRecord } from "../read-record.js";
import type { modSessionKey } from "./identity.js";

type outcome<T, R> = { kind: "ok"; value: T } | { kind: "issue"; reason: R };
const commonReasons = ["unavailable", "session-ended"] as const;
type commonReason = (typeof commonReasons)[number];

function isCommonReason(value: unknown): value is commonReason {
  return commonReasons.some((reason) => reason === value);
}
export type readOutcome = outcome<{ balanceBn: number }, commonReason | "read-failed">;
export type creditOutcome = outcome<
  { beforeBn: number; afterBn: number },
  commonReason | "invalid-amount" | "credit-rejected" | "outcome-unknown"
>;
type envelope = { owner: modSessionKey; requestId: string };
export type treasuryRequest = envelope &
  ({ operation: "read" } | { operation: "credit"; amountBn: number });
export type treasuryReply = envelope &
  ({ operation: "read"; outcome: readOutcome } | { operation: "credit"; outcome: creditOutcome });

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
  if (record.operation === "read" && !("amountBn" in record)) return { ...base, operation: "read" };
  if (record.operation === "credit" && finite(record.amountBn))
    return { ...base, operation: "credit", amountBn: record.amountBn };
  return undefined;
}

export function decodeTreasuryReply(input: unknown): treasuryReply | undefined {
  const record = readRecord(input);
  if (!record || "amountBn" in record) return undefined;
  const base = decodeEnvelope(record);
  const outcome = readRecord(record.outcome);
  if (!base || !outcome) return undefined;
  const { operation } = record;
  if (outcome.kind === "issue" && !("value" in outcome)) {
    const { reason } = outcome;
    if (operation === "read" && (isCommonReason(reason) || reason === "read-failed")) {
      return { ...base, operation, outcome: { kind: "issue", reason } };
    }
    if (
      operation === "credit" &&
      (isCommonReason(reason) ||
        reason === "invalid-amount" ||
        reason === "credit-rejected" ||
        reason === "outcome-unknown")
    ) {
      return { ...base, operation, outcome: { kind: "issue", reason } };
    }
  }
  if (outcome.kind !== "ok" || "reason" in outcome) return undefined;
  const value = readRecord(outcome.value);
  if (!value) return undefined;
  if (
    operation === "read" &&
    finite(value.balanceBn) &&
    !("beforeBn" in value || "afterBn" in value)
  ) {
    return { ...base, operation, outcome: { kind: "ok", value: { balanceBn: value.balanceBn } } };
  }
  if (
    operation === "credit" &&
    finite(value.beforeBn) &&
    finite(value.afterBn) &&
    !("balanceBn" in value)
  ) {
    return {
      ...base,
      operation,
      outcome: { kind: "ok", value: { beforeBn: value.beforeBn, afterBn: value.afterBn } },
    };
  }
  return undefined;
}
