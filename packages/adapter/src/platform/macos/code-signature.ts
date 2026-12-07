import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runCodesign = promisify(execFile);

export class CodeSignatureError extends Error {
  readonly invalidSeal: boolean;

  constructor(operation: string, bundle: string, cause: unknown) {
    const result = cause as { code?: number | string; signal?: string; stderr?: string };
    const stderr = result.stderr?.trim();
    super(
      `codesign ${operation} ${bundle} (${result.signal ?? result.code ?? "unknown"}): ${stderr || String(cause)}`,
      { cause },
    );
    this.invalidSeal = operation === "verify" && result.code === 1 && !result.signal;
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
