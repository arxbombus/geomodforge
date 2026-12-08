type capabilityId = "treasury";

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
