import type { modId, modIdentity } from "./identity.js";

export const reservedDescriptorKey = "geomodforge-package";
export const reservedDescriptorPath = "geomodforge/package.json";
export const nativePackage = {
  manifest: "mod.json",
  worker: "worker.js",
  locale: "en",
  localeFile: "locales/en.json",
  contentApi: 3,
  tier: "code",
} as const;
export type nativeManifest = modIdentity & {
  name: string;
  contentApi: typeof nativePackage.contentApi;
  tier: typeof nativePackage.tier;
  requires: readonly modId[];
  script: typeof nativePackage.worker;
  locales: { [nativePackage.locale]: typeof nativePackage.localeFile };
  data: { [reservedDescriptorKey]: typeof reservedDescriptorPath };
};
