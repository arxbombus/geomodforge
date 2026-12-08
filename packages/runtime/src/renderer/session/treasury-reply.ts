import {
  decodeTreasuryReply,
  readRecord,
  type treasuryReply,
  type treasuryRequest,
} from "@geomodforge/contracts";
import { treasuryCommandCode } from "../../shared/treasury-names.js";

export const treasuryReplyKind = {
  matched: "matched",
  unavailable: "unavailable",
  refused: "refused",
  commandFailed: "command-failed",
  malformed: "malformed",
} as const;

export function treasuryResponse(
  value: unknown,
  request: treasuryRequest,
  name: string,
):
  | { kind: typeof treasuryReplyKind.matched; reply: treasuryReply }
  | {
      kind: Exclude<
        (typeof treasuryReplyKind)[keyof typeof treasuryReplyKind],
        typeof treasuryReplyKind.matched
      >;
    } {
  const outer = readRecord(value);
  const data = readRecord(outer?.data);
  if (!outer || !data || data.modId !== request.owner.modId || data.name !== name)
    return { kind: treasuryReplyKind.malformed };
  if (outer.ok === false) {
    if (outer.code === treasuryCommandCode.unknown || outer.code === treasuryCommandCode.modFailed)
      return { kind: treasuryReplyKind.unavailable };
    if (outer.code === treasuryCommandCode.refused) return { kind: treasuryReplyKind.refused };
    if (outer.code === treasuryCommandCode.commandFailed)
      return { kind: treasuryReplyKind.commandFailed };
    return { kind: treasuryReplyKind.malformed };
  }
  if (
    outer.ok !== true ||
    outer.code !== treasuryCommandCode.completed ||
    typeof data.json !== "string"
  )
    return { kind: treasuryReplyKind.malformed };
  try {
    const reply = decodeTreasuryReply(JSON.parse(data.json));
    const key = request.owner.campaign;
    if (
      reply?.owner.modId === request.owner.modId &&
      reply.requestId === request.requestId &&
      reply.operation === request.operation &&
      reply.owner.campaign.connectionId === key.connectionId &&
      reply.owner.campaign.sessionId === key.sessionId &&
      reply.owner.campaign.sessionEpoch === key.sessionEpoch
    )
      return { kind: treasuryReplyKind.matched, reply };
  } catch {
    return { kind: treasuryReplyKind.malformed };
  }
  return { kind: treasuryReplyKind.malformed };
}
