import type { bindingKey } from "./artifacts.js";
import type { gameBuildKey } from "./identity.js";
import { macBuild } from "./macos-steam-1-2-2.js";

export function createBindingKey(build: gameBuildKey = macBuild): bindingKey {
  return { build, generatorRevision: "5", bindingSchemaVersion: 1 };
}
