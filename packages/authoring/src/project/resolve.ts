import { matchVersionRange, versionMatch } from "@geomodforge/contracts";
import type { modDefinition } from "@geomodforge/sdk";
import { authoredProject } from "../model.js";

export function resolveMod(mod: modDefinition | undefined, sdkVersion: string | undefined) {
  if (!mod) throw new Error(`Missing named ${authoredProject.mod} export.`);
  if (!sdkVersion || matchVersionRange(sdkVersion, mod.sdkRange) !== versionMatch.compatible)
    throw new Error(`Installed SDK version does not satisfy ${mod.sdkRange}.`);
  return mod;
}
