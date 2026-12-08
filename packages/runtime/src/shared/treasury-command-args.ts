import type { campaignKey, treasuryRequest } from "@geomodforge/contracts";
import { treasuryOperation } from "@geomodforge/contracts";

type stamp = [connectionId: string, sessionId: string, epoch: number, requestId: string];
type commandArgs = stamp | [...stamp, amountBn: number];

export function encodeTreasuryCommandArgs(request: treasuryRequest): commandArgs {
  const { connectionId, sessionId, sessionEpoch } = request.owner.campaign;
  const stamp: stamp = [connectionId, sessionId, sessionEpoch, request.requestId];
  return request.operation === treasuryOperation.credit ? [...stamp, request.amountBn] : stamp;
}

export function decodeTreasuryCommandArgs(
  input: unknown,
  operation: treasuryRequest["operation"],
  key: campaignKey,
) {
  if (!Array.isArray(input) || input.length !== (operation === treasuryOperation.credit ? 5 : 4))
    return;
  const [connectionId, sessionId, epoch, requestId, amountBn]: unknown[] = input;
  if (
    connectionId !== key.connectionId ||
    sessionId !== key.sessionId ||
    epoch !== key.sessionEpoch ||
    typeof requestId !== "string" ||
    requestId.length === 0 ||
    requestId.length > 200
  )
    return;
  // Keep an invalid amount distinct from an invalid scope so credit can return invalid-amount.
  return { args: input, requestId, amountBn: typeof amountBn === "number" ? amountBn : undefined };
}
