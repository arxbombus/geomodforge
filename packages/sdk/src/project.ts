import type { capabilityId } from "./vocabulary.js";

export type modDefinition = {
  id: string;
  name: string;
  version: string;
  sdkRange: string;
  capabilities: {
    required: readonly capabilityId[];
    optional: readonly capabilityId[];
  };
};

export function defineMod(definition: modDefinition): modDefinition {
  return definition;
}
