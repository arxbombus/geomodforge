import type { result } from "@geomodforge/contracts";
import {
  bindingCode as bindingFailure,
  bindingGroupTag,
  capabilityId,
  diagnosticSeverity,
  diagnosticStage,
  pristineRole,
  resultKind,
} from "@geomodforge/contracts";
import { resolveMappings } from "./discovery/resolve-mappings.js";
import { type generatedBindings, packBindings } from "./emission/pack.js";
import { availability } from "./emission/report.js";
import { openSources, SourceFault } from "./source/macos/open-sources.js";
import { createBindingKey } from "./targets/binding-key.js";
import { macTarget } from "./targets/macos/steam-1-2-2.js";
import type {
  bindingCode,
  bindingTarget,
  generationInputs,
  targetReader,
} from "./targets/target.js";

export type { bindingCode, generatedBindings, generationInputs };

export function generateBindings(inputs: generationInputs) {
  return generateForTarget(inputs, macTarget);
}

export async function generateForTarget(
  inputs: generationInputs,
  target: bindingTarget,
  read: targetReader = openSources,
): Promise<result<generatedBindings, bindingCode>> {
  const { build, header } = target;
  const selected = inputs.build;
  if (
    selected.keyVersion !== build.keyVersion ||
    selected.gameVersion !== build.gameVersion ||
    selected.store.kind !== build.store.kind ||
    selected.store.appId !== build.store.appId ||
    selected.store.buildId !== build.store.buildId ||
    selected.target.platform !== build.target.platform ||
    selected.target.arch !== build.target.arch ||
    inputs.asarHeaderSha256 !== header ||
    !Object.values(pristineRole).every(
      (role) =>
        selected.pristine[role]?.sizeBytes === build.pristine[role].sizeBytes &&
        selected.pristine[role]?.sha256 === build.pristine[role].sha256,
    )
  ) {
    return {
      kind: resultKind.refused,
      diagnostic: {
        code: bindingFailure.targetMismatch,
        severity: diagnosticSeverity.error,
        stage: diagnosticStage.inspect,
        message: "Inspect the selected build and its pristine fingerprints",
      },
    };
  }

  try {
    const observations = await read(inputs.bundleRoot, target);
    const boot = resolveMappings(bindingGroupTag.boot, target.boot, observations);
    const treasury = resolveMappings(
      capabilityId.treasury,
      target.treasury,
      observations,
      boot.findings.length ? [] : boot.resolved.hooks,
    );
    const key = createBindingKey(build);
    return {
      kind: resultKind.ok,
      diagnostics: [],
      value: {
        pack: packBindings(
          key,
          boot.findings.length ? undefined : boot.resolved,
          treasury.findings.length
            ? undefined
            : { ...treasury.resolved, workerLedger: target.workerLedger },
        ),
        report: {
          key,
          bootstrap: availability(boot.findings),
          capabilities: { [capabilityId.treasury]: availability(treasury.findings) },
        },
      },
    };
  } catch (error) {
    const fault = error instanceof SourceFault ? error : undefined;
    return {
      kind: resultKind.failed,
      diagnostic: {
        code: fault?.code ?? bindingFailure.sourceUnreadable,
        severity: diagnosticSeverity.error,
        stage: diagnosticStage.inspect,
        message: `Inspect ${fault?.subject ?? "the selected bundle"} and repeat source verification`,
      },
    };
  }
}
