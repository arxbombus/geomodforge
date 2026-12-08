import type { FileHandle } from "node:fs/promises";
import {
  installerDiagnostic,
  macBuild,
  macBundleName,
  macManifestName,
} from "@geomodforge/contracts";
import { comparison, InputChanged, InspectionFailure } from "../../model/errors.js";
import { CodeSignatureError, checkCodeSignature } from "./code-signature.js";
import { inspectGameState } from "./game-state.js";
import { readSteamFields } from "./steam-fields.js";

export const layout = {
  bundle: macBundleName,
  steamCommon: "common",
  installDirectory: "Geoplanetical",
  manifest: macManifestName,
  manifestRoot: "appstate",
  appId: "appid",
  buildId: "buildid",
  installdir: "installdir",
} as const;

export async function verifyManifest(file: FileHandle, size: number, filePath: string) {
  if (size > 1024 * 1024)
    throw new InspectionFailure(installerDiagnostic.malformed, "Manifest exceeds size limit.");
  const bytes = Buffer.alloc(size);
  const { bytesRead } = await file.read(bytes, 0, size, 0);
  if (bytesRead !== size) throw new InputChanged(filePath);
  let fields: ReturnType<typeof readSteamFields>;
  try {
    fields = readSteamFields(bytes, layout.manifestRoot);
  } catch (cause) {
    throw new InspectionFailure(
      installerDiagnostic.malformed,
      "Malformed Steam manifest.",
      [],
      cause,
    );
  }
  const expected = [
    [layout.appId, macBuild.store.appId],
    [layout.buildId, macBuild.store.buildId],
    [layout.installdir, layout.installDirectory],
  ] as const;
  const differences = expected.flatMap(([field, pin]) => {
    const actual = fields.get(field);
    return actual === pin
      ? []
      : [comparison(field, pin, typeof actual === "string" ? actual : null)];
  });
  if (differences.length)
    throw new InspectionFailure(
      installerDiagnostic.identity,
      "Steam manifest does not match the pinned build and install directory.",
      differences,
    );
}

export async function verifyExecutable(file: FileHandle) {
  const bytes = Buffer.alloc(8);
  const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
  if (
    bytesRead !== bytes.length ||
    bytes.readUInt32LE(0) !== 0xfeedfacf ||
    bytes.readUInt32LE(4) !== 0x0100000c
  )
    throw new InspectionFailure(
      installerDiagnostic.identity,
      "Expected a thin arm64 Mach-O executable.",
    );
}

export { signStage } from "./sign-stage.js";
export { checkCodeSignature, inspectGameState };

export function isInvalidSignature(error: unknown) {
  return error instanceof CodeSignatureError && error.invalidSeal;
}

export { inspectBundleSpace } from "./bundle-space.js";
