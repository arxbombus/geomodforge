import { nativePresentationKey } from "@geomodforge/contracts";
import { inventoryField } from "../../shared/inventory-record.js";
import type { nativeHost } from "./inventory.js";

export const presentationCapture = Symbol.for(nativePresentationKey);

type asset = { family: string; key: string; publicValue: object; url?: string };
export type presentation = Record<string, Record<string, { modId: string }>> & {
  [presentationCapture]?: { entries: [string, asset][]; images: Map<string, unknown> };
};

export function applyPresentation(
  snapshot: nativeHost[typeof inventoryField.snapshot],
  refused: ReadonlySet<string>,
) {
  const assets = snapshot[inventoryField.assets];
  const capture = assets[presentationCapture];
  if (!capture) return;
  delete assets[presentationCapture];
  if (!refused.size) return;

  for (const family of Object.values(assets))
    for (const key of Object.keys(family)) delete family[key];
  snapshot[inventoryField.conflicts].length = 0;
  for (const [modId, asset] of capture.entries) {
    if (refused.has(modId)) {
      if (asset.url) capture.images.delete(asset.url);
      continue;
    }
    const existing = assets[asset.family];
    const family: NonNullable<typeof existing> = existing ?? Object.create(null);
    assets[asset.family] = family;
    const previous = family[asset.key];
    if (previous)
      snapshot[inventoryField.conflicts].push({
        family: asset.family,
        key: asset.key,
        previous: previous.modId,
        winner: modId,
      });
    family[asset.key] = { ...asset.publicValue, modId };
  }
}
