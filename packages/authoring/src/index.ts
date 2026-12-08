import {
  diagnosticSeverity,
  diagnosticStage,
  type result,
  resultKind,
} from "@geomodforge/contracts";
import { compilePage } from "./compile/compile.js";
import { readLinkage } from "./compile/read-linkage.js";
import { type authoringBuildCode, authoringBuildCodes, type buildModRequest } from "./model.js";
import { writeFolder } from "./package/write-folder.js";
import { readProject } from "./project/input.js";
import { resolveMod } from "./project/resolve.js";

export async function buildMod(
  request: buildModRequest,
): Promise<result<void, authoringBuildCode>> {
  let code: authoringBuildCode = authoringBuildCodes.project;
  try {
    const project = await readProject(request.projectDirectory);
    const mod = resolveMod(project.mod, project.sdkVersion);
    code = authoringBuildCodes.compile;
    const { manifest, worker } = await readLinkage(request.runtimeDirectory);
    const page = await compilePage(request, manifest);
    code = authoringBuildCodes.package;
    await writeFolder({
      destination: request.destination,
      mod,
      runtimeRange: manifest.runtimeRange,
      worker,
      page,
    });
    return { kind: resultKind.ok, value: undefined, diagnostics: [] };
  } catch (error) {
    return {
      kind: resultKind.failed,
      diagnostic: {
        code,
        severity: diagnosticSeverity.error,
        stage: diagnosticStage.build,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
