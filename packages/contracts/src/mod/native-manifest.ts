import type { modId, modIdentity } from "./identity.js";

export const reservedDescriptorKey = "geomodforge-package";
export const reservedDescriptorPath = "geomodforge/package.json";
export type nativeManifest = modIdentity & {
  name: string;
  contentApi: 3;
  tier: "code";
  requires: readonly modId[];
  script: "worker.js";
  locales: { en: "locales/en.json" };
  data: { [reservedDescriptorKey]: typeof reservedDescriptorPath };
};
