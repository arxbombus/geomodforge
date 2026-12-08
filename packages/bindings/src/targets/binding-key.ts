import { type bindingKey, type gameBuildKey, macBuild } from "@geomodforge/contracts";

export function createBindingKey(build: gameBuildKey = macBuild): bindingKey {
  return { build, generatorRevision: "4", bindingSchemaVersion: 1 };
}
