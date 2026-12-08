import type { realmOutputLabel, runtimeRealm } from "@geoplanetical-modkit/contracts";

declare const runtimeBuildKey: realmOutputLabel["key"];

export function labelFor<Realm extends runtimeRealm>(realm: Realm) {
  return { key: runtimeBuildKey, realm } satisfies realmOutputLabel;
}
