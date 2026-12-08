import { capabilityId, defineMod } from "@geomodforge/sdk";

export const mod = defineMod({
  id: "example.qualification-panel",
  name: "Qualification Panel",
  version: "1.0.0",
  sdkRange: "^0.1.0",
  capabilities: { required: [], optional: [capabilityId.treasury] },
});
