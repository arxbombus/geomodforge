import type { modId } from "../mod/identity.js";

export type campaignKey = { connectionId: string; sessionId: string; sessionEpoch: number };
export type modSessionKey = { modId: modId; campaign: campaignKey };
