import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  installerDiagnostic,
  installerFlag,
  installerTargetClass,
  macBundleName,
  qualificationRefusal,
  resultKind,
} from "@geomodforge/contracts";
import { status } from "@geomodforge/installer";

const baseline = process.argv.includes("--mac-baseline");
try {
  const { values } = parseArgs({
    options: {
      "mac-baseline": { type: "boolean" },
      "game-root": { type: "string" },
      [installerFlag.manifest]: { type: "string" },
    },
  });
  const gameRoot = values["game-root"];
  const manifestPath = values[installerFlag.manifest];
  if (!gameRoot || !manifestPath)
    throw new Error(
      `Usage: check-preflight.ts --game-root <path> --${installerFlag.manifest} <path>`,
    );
  const result = await status({ bundlePath: join(gameRoot, macBundleName), manifestPath });
  if (!baseline) console.log(JSON.stringify(result, null, 2));
  if (
    result.kind === resultKind.ok &&
    result.value.classification === installerTargetClass.pristine &&
    !result.diagnostics.length
  ) {
    if (baseline) {
      const { build, asarHeaderSha256 } = result.value;
      console.log(JSON.stringify({ build, asarHeaderSha256 }));
    }
  } else {
    if (baseline) {
      const refusals = {
        [installerDiagnostic.identity]: qualificationRefusal.unsupported,
        [installerDiagnostic.unsupported]: qualificationRefusal.unsupported,
        [installerDiagnostic.integrity]: qualificationRefusal.integrity,
        [installerDiagnostic.fingerprint]: qualificationRefusal.fingerprint,
        [installerDiagnostic.missing]: qualificationRefusal.missing,
        [installerDiagnostic.changed]: qualificationRefusal.changed,
        [installerDiagnostic.malformed]: qualificationRefusal.malformed,
      };
      const code =
        result.kind === resultKind.ok ? result.diagnostics[0]?.code : result.diagnostic.code;
      console.error(
        code
          ? (refusals[code as keyof typeof refusals] ?? qualificationRefusal.unreadable)
          : qualificationRefusal.fingerprint,
      );
      const details = result.kind === resultKind.ok ? result.diagnostics : [result.diagnostic];
      if (details.length) console.error(JSON.stringify(details));
    }
    process.exitCode = 1;
  }
} catch (error) {
  console.error(baseline ? qualificationRefusal.malformed : String(error));
  process.exitCode = 1;
}
