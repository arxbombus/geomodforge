import { qualificationFixture } from "@geomodforge/contracts";
import { capabilityId, defineMod } from "@geomodforge/sdk";

export const mod = defineMod({
  id: qualificationFixture.secondary,
  name: "Qualification Second Owner",
  version: "1.0.0",
  sdkRange: "^0.1.0",
  capabilities: { required: [], optional: [capabilityId.treasury] },
});
