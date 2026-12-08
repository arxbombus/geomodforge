import { reservedDescriptorKey } from "@geomodforge/contracts";
import type { inventoryRecord, manifest, nativeScript } from "../../shared/inventory-record.js";
import {
  inventoryField,
  inventoryMode,
  inventoryOrigin,
  inventoryStatus,
} from "../../shared/inventory-record.js";
import { launchGrantKey, stripLaunchGrant } from "../../shared/launch-grant.js";

import type { presentation } from "./presentation.js";

type source =
  | { kind: typeof inventoryOrigin.local; folder: string }
  | { kind: typeof inventoryOrigin.workshop; itemId: string };
type candidate = {
  root: string;
  rowKey: string;
  [inventoryField.source]: source;
  manifest?: manifest;
};

export type nativeHost = {
  [inventoryField.inventory]: {
    [inventoryField.candidates]: readonly candidate[];
  } | null;
  [inventoryField.snapshot]: {
    [inventoryField.assets]: presentation;
    [inventoryField.conflicts]: {
      family: string;
      key: string;
      previous: string;
      winner: string;
    }[];
    [inventoryField.mode]: (typeof inventoryMode)[keyof typeof inventoryMode];
    [inventoryField.order]: readonly string[];
    [inventoryField.mods]: readonly {
      id: string;
      version: string;
      [inventoryField.source]: source;
      status: string;
      code: boolean;
      fingerprint: unknown;
    }[];
  };
  [inventoryField.scripts]: readonly nativeScript[];
};

function sameSource(a: source, b: source) {
  return a.kind === inventoryOrigin.local
    ? b.kind === inventoryOrigin.local && a.folder === b.folder
    : b.kind === inventoryOrigin.workshop && a.itemId === b.itemId;
}

export function captureInventory(host: nativeHost): inventoryRecord[] {
  const { [inventoryField.snapshot]: snapshot, [inventoryField.inventory]: inventory } = host;
  if (snapshot[inventoryField.mode] !== inventoryMode.normal || !inventory) return [];
  const discovered = inventory[inventoryField.candidates].flatMap((candidate) =>
    candidate.manifest ? [{ ...candidate, manifest: candidate.manifest }] : [],
  );
  return snapshot[inventoryField.order].map((id) => {
    const active = snapshot[inventoryField.mods].filter(
      (row) => row.id === id && row.status === inventoryStatus.active,
    );
    const row = active.length === 1 ? active[0] : undefined;
    const scripts = host[inventoryField.scripts].filter((record) => record.modId === id);
    const candidates = discovered.filter(
      (candidate) =>
        candidate.manifest.id === id &&
        active.some(
          (match) =>
            match.version === candidate.manifest.version &&
            sameSource(match[inventoryField.source], candidate[inventoryField.source]),
        ),
    );
    const reserved =
      scripts.some((script) => Object.hasOwn(script.data, reservedDescriptorKey)) ||
      candidates.some(
        ({ manifest }) => manifest.data && Object.hasOwn(manifest.data, reservedDescriptorKey),
      );
    const script = scripts.length === 1 ? scripts[0] : undefined;
    const candidate = candidates.length === 1 ? candidates[0] : undefined;
    const joined =
      row &&
      script &&
      candidate &&
      row.code &&
      script.version === row.version &&
      script.file === candidate.manifest.script &&
      candidate[inventoryField.source].kind === inventoryOrigin.local
        ? {
            root: candidate.root,
            rowKey: candidate.rowKey,
            manifest: structuredManifest(candidate.manifest),
            fingerprint: row.fingerprint,
            script: { ...script, data: { ...script.data } },
          }
        : undefined;
    return {
      id,
      version: row?.version ?? "",
      reserved,
      ordinary:
        reserved || !script
          ? undefined
          : Object.hasOwn(script.data, launchGrantKey)
            ? { ...script, data: stripLaunchGrant(script.data) }
            : script,
      joined,
    };
  });
}

function structuredManifest(manifest: manifest): manifest {
  return {
    ...manifest,
    ...(manifest.locales && { locales: { ...manifest.locales } }),
    ...(manifest.data && { data: { ...manifest.data } }),
  };
}
