import type { realmOutputLabel, runtimeRealm } from "@geomodforge/contracts";

declare const runtimeBuildKey: realmOutputLabel["key"];

export function labelFor<Realm extends runtimeRealm>(realm: Realm) {
  return { key: runtimeBuildKey, realm } satisfies realmOutputLabel;
}
