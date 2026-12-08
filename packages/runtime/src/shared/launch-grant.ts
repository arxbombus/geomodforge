import { capabilityId } from "@geomodforge/contracts";
export const launchGrantKey = "@geomodforge/launch-grant";

export type launchGrant = {
  modId: string;
  modVersion: string;
  capability: typeof capabilityId.treasury;
  connectionId: string;
};

export function decodeLaunchGrant(value: unknown, modId: string, modVersion: string) {
  if (typeof value !== "string") return;
  try {
    const grant = JSON.parse(value) as launchGrant | null;
    if (
      grant?.modId === modId &&
      grant.modVersion === modVersion &&
      grant.capability === capabilityId.treasury &&
      typeof grant.connectionId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        grant.connectionId,
      )
    )
      return grant;
  } catch {
    return;
  }
}

export function stripLaunchGrant<T>(data: Record<string, T>) {
  if (!Object.hasOwn(data, launchGrantKey)) return data;
  const clean = { ...data };
  delete clean[launchGrantKey];
  return clean;
}
