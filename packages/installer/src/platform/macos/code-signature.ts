import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { installerDiagnostic } from "@geomodforge/contracts";
import { FileFailure, InspectionFailure } from "../../model/errors.js";

const runCodesign = promisify(execFile);

export class CodeSignatureError extends FileFailure {
  readonly invalidSeal: boolean;

  constructor(operation: string, bundle: string, cause: unknown) {
    const result = cause as { code?: number | string; signal?: string; stderr?: string };
    const stderr = result.stderr?.trim();
    const invalidSeal = operation === "verify" && result.code === 1 && !result.signal;
    super(
      bundle,
      new InspectionFailure(
        invalidSeal ? installerDiagnostic.integrity : installerDiagnostic.inspection,
        `codesign ${operation} ${bundle} (${result.signal ?? result.code ?? "unknown"}): ${stderr || String(cause)}`,
        [],
        cause,
      ),
    );
    this.invalidSeal = invalidSeal;
  }
}

export async function checkCodeSignature(
  bundle: string,
  operation: "verify" | "sign" = "verify",
  run = runCodesign,
) {
  const flags =
    operation === "verify" ? ["--verify", "--deep", "--strict"] : ["--force", "--sign", "-"];
  try {
    await run("/usr/bin/codesign", [...flags, bundle], {
      timeout: 120_000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
    });
  } catch (cause) {
    throw new CodeSignatureError(operation, bundle, cause);
  }
}
