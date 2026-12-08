import {
  decodeTreasuryReply,
  readRecord,
  type treasuryReply,
  type treasuryRequest,
} from "@geomodforge/contracts";
import { treasuryCommandCode } from "../../shared/treasury-names.js";

export function treasuryResponse(
  value: unknown,
  request: treasuryRequest,
  name: string,
):
  | { kind: "matched"; reply: treasuryReply }
  | {
      kind: "unavailable" | "refused" | "command-failed" | "malformed";
    } {
  const outer = readRecord(value);
  const data = readRecord(outer?.data);
  if (!outer || !data || data.modId !== request.owner.modId || data.name !== name)
    return { kind: "malformed" };
  if (outer.ok === false) {
    if (outer.code === treasuryCommandCode.unknown || outer.code === treasuryCommandCode.modFailed)
      return { kind: "unavailable" };
    if (outer.code === treasuryCommandCode.refused) return { kind: "refused" };
    if (outer.code === treasuryCommandCode.commandFailed) return { kind: "command-failed" };
    return { kind: "malformed" };
  }
  if (
    outer.ok !== true ||
    outer.code !== treasuryCommandCode.completed ||
    typeof data.json !== "string"
  )
    return { kind: "malformed" };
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
      return { kind: "matched", reply };
  } catch {
    return { kind: "malformed" };
  }
  return { kind: "malformed" };
}
