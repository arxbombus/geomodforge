import { type bindingKey, type gameBuildKey, macBuild } from "@geoplanetical-modkit/contracts";

export function createBindingKey(build: gameBuildKey = macBuild): bindingKey {
  return { build, generatorRevision: "3", bindingSchemaVersion: 1 };
}
