import type { modIdentity } from "../mod/identity.js";

export type devGeneration = { pairingId: string; mod: modIdentity; revision: number };

export const pairingRecord = {
  directory: "geomodforge-pairings",
  invitation: "invitation.json",
  current: "current.json",
  generation: "generation-",
  snapshot: "snapshot.json",
  fields: { id: "id", scope: "scope", baseline: "baseline", revision: "revision", style: "style" },
} as const;
