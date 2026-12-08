import { defineMod, type modDefinition } from "@geoplanetical-modkit/sdk";

export const mod: modDefinition = defineMod({
  id: "example.treasury",
  name: "Treasury",
  version: "1.0.0",
  sdkRange: "^0.1.0",
  capabilities: { required: [], optional: ["treasury"] },
});
