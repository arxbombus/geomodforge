export const capabilityId = { treasury: "treasury" } as const;
export type capabilityId = (typeof capabilityId)[keyof typeof capabilityId];
