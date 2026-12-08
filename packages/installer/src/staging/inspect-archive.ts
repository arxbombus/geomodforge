import type { FileHandle } from "node:fs/promises";
import { decode, readAsar, readCheckedPacked } from "@geomodforge/asar-source";
import { installerDiagnostic, macBuild, macMember, readRecord } from "@geomodforge/contracts";

import { comparison, InspectionFailure } from "../model/errors.js";

export async function inspectArchive(file: FileHandle, size: number) {
  const archive = await readAsar(file, size);
  const bytes = await readCheckedPacked(
    archive,
    macMember.manifest,
    1024 * 1024,
    (expected, observed, label) => {
      if (expected !== observed)
        throw new InspectionFailure(installerDiagnostic.integrity, `${label} mismatch`, [
          comparison(label, expected, observed),
        ]);
    },
  );
  let manifest: unknown;
  try {
    manifest = JSON.parse(decode(bytes));
  } catch (cause) {
    throw new InspectionFailure(
      installerDiagnostic.malformed,
      "Malformed ASAR game manifest.",
      [],
      cause,
    );
  }
  const version = readRecord(manifest)?.version;
  if (version !== macBuild.gameVersion) {
    throw new InspectionFailure(
      installerDiagnostic.identity,
      "ASAR game version does not match the pinned build.",
      [
        comparison(
          "game version",
          macBuild.gameVersion,
          typeof version === "string" ? version : null,
        ),
      ],
    );
  }
  return archive.headerDigest;
}
