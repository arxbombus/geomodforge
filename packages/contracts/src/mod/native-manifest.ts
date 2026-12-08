import type { modId, modIdentity } from "./identity.js";

export const reservedDescriptorKey = "modkit-package";
export const reservedDescriptorPath = "modkit/package.json";
export type nativeManifest = modIdentity & {
  name: string;
  contentApi: 3;
  tier: "code";
  requires: readonly modId[];
  script: "worker.js";
  locales: { en: "locales/en.json" };
  data: { [reservedDescriptorKey]: typeof reservedDescriptorPath };
};
