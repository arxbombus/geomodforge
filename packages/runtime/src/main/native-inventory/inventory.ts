import { reservedDescriptorKey } from "@geomodforge/contracts";

import type { inventoryRecord, manifest, nativeScript } from "../../shared/inventory-record.js";
import { launchGrantKey, stripLaunchGrant } from "../../shared/launch-grant.js";

import type { presentation } from "./presentation.js";

type source = { kind: "local"; folder: string } | { kind: "workshop"; itemId: string };
type candidate = { root: string; rowKey: string; source: source; manifest?: manifest };

export type nativeHost = {
  inventory: { candidates: readonly candidate[] } | null;
  snapshot: {
    assets: presentation;
    conflicts: { family: string; key: string; previous: string; winner: string }[];
    mode: "normal" | "disabled" | "recovery";
    order: readonly string[];
    mods: readonly {
      id: string;
      version: string;
      source: source;
      status: string;
      code: boolean;
      fingerprint: unknown;
    }[];
  };
  scripts: readonly nativeScript[];
};

function sameSource(a: source, b: source) {
  return a.kind === "local"
    ? b.kind === "local" && a.folder === b.folder
    : b.kind === "workshop" && a.itemId === b.itemId;
}

export function captureInventory(host: nativeHost): inventoryRecord[] {
  if (host.snapshot.mode !== "normal" || !host.inventory) return [];
  const discovered = host.inventory.candidates.flatMap((candidate) =>
    candidate.manifest ? [{ ...candidate, manifest: candidate.manifest }] : [],
  );
  return host.snapshot.order.map((id) => {
    const active = host.snapshot.mods.filter((row) => row.id === id && row.status === "active");
    const row = active.length === 1 ? active[0] : undefined;
    const scripts = host.scripts.filter((record) => record.modId === id);
    const candidates = discovered.filter(
      (candidate) =>
        candidate.manifest.id === id &&
        active.some(
          (match) =>
            match.version === candidate.manifest.version &&
            sameSource(match.source, candidate.source),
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
      candidate.source.kind === "local"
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
