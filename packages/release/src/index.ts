import { type releaseCode, type result, resultKind } from "@geomodforge/contracts";
import { checkAgreement } from "./agreement/check.js";
import { encodeImage } from "./image/encode.js";

export function composeReleaseImage(
  inputs: Parameters<typeof checkAgreement>[0],
): result<Uint8Array, releaseCode> {
  const checked = checkAgreement(inputs);
  if (checked.kind !== resultKind.ok) return checked;
  return { kind: resultKind.ok, value: encodeImage(checked.value), diagnostics: [] };
}
