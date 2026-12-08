import { resolve } from "node:path";
import type { modDefinition } from "@geomodforge/sdk";
import { runnerImport } from "vite";
import { authoredProject } from "../model.js";

export async function readProject(root: string) {
  const config = { root, configFile: false, envDir: false } as const;
  const [{ module: project }, { module: sdk }] = await Promise.all([
    runnerImport<Partial<Record<typeof authoredProject.mod, modDefinition>>>(
      resolve(root, authoredProject.config),
      config,
    ),
    runnerImport<Partial<Record<typeof authoredProject.sdkVersion, string>>>(
      "@geomodforge/sdk",
      config,
    ),
  ]);
  return { mod: project[authoredProject.mod], sdkVersion: sdk[authoredProject.sdkVersion] };
}
