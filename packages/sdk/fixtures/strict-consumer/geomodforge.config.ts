import { capabilityId, defineMod, type modDefinition } from "@geomodforge/sdk";

export const mod: modDefinition = defineMod({
  id: "example.treasury",
  name: "Treasury",
  version: "1.0.0",
  sdkRange: "^0.1.0",
  capabilities: { required: [], optional: [capabilityId.treasury] },
});

// @ts-expect-error Unrecognized capability IDs are rejected by the SDK.
const unknownCapability: capabilityId = "unknown";
void unknownCapability;
