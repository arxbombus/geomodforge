import { type bindingKey, type gameBuildKey, macBuild } from "@geomodforge/contracts";

export function createBindingKey(build: gameBuildKey = macBuild): bindingKey {
  return { build, generatorRevision: "3", bindingSchemaVersion: 1 };
}
