import {
  decodeCompiledDescriptor,
  matchVersionRange,
  reservedDescriptorKey,
  reservedDescriptorPath,
} from "@geomodforge/contracts";
import { type inventoryRecord, ordinaryRecords } from "../../shared/inventory-record.js";
import type { launchRow, roleBytes, scope } from "../../shared/launch-record.js";
import type { workerGrant } from "./worker-grants.js";

type launchOptions = {
  profile: string;
  sdkVersion: string;
  runtimeVersion: string;
  workerRecipe: string;
  issuedRuntimeRange: string;
  capabilities: readonly string[];
  canonicalFolder(root: string): Promise<string>;
  readRole(root: string, relative: string): Promise<Uint8Array>;
  approved(scope: scope): boolean;
  newHandle(): string;
  digest(value: string): string;
};

export async function decideLaunch(records: readonly inventoryRecord[], host: launchOptions) {
  const rows: launchRow[] = [];
  const eligible = new Map<inventoryRecord, workerGrant>();
  for (const record of records) {
    if (!record.reserved) continue;
    const handle = host.newHandle();
    const row: launchRow = {
      public: {
        handle,
        id: record.id,
        version: record.version,
        rowKey: record.joined?.rowKey ?? null,
        status: "refused",
      },
    };
    rows.push(row);
    try {
      if (!record.joined) continue;
      const { manifest, root, fingerprint, script } = record.joined;
      if (
        manifest.contentApi !== 3 ||
        manifest.script !== "worker.js" ||
        manifest.locales?.en !== "locales/en.json" ||
        manifest.data?.[reservedDescriptorKey] !== reservedDescriptorPath
      )
        continue;
      const descriptor = script.data[reservedDescriptorKey];
      if (typeof descriptor !== "string") continue;
      const decoded = decodeCompiledDescriptor(JSON.parse(descriptor));
      if (decoded.kind !== "ok") continue;
      const { sdkRange, runtimeRange, requiredCapabilities, optionalCapabilities, roles } =
        decoded.value;
      if (
        matchVersionRange(host.sdkVersion, sdkRange) !== "compatible" ||
        runtimeRange !== host.issuedRuntimeRange ||
        matchVersionRange(host.runtimeVersion, runtimeRange) !== "compatible" ||
        script.source !== host.workerRecipe ||
        requiredCapabilities.some((cap) => !host.capabilities.includes(cap))
      )
        continue;
      const scope = {
        profile: host.profile,
        folder: await host.canonicalFolder(root),
        id: record.id,
        version: record.version,
      };
      row.scope = scope;
      if (!host.approved(scope)) {
        row.public.status = "approval-required";
        continue;
      }
      const bytes = new Map<Parameters<roleBytes["get"]>[0], Uint8Array>();
      for (const role of roles)
        bytes.set(role.role, Uint8Array.from(await host.readRole(root, role.path)));
      const declared =
        requiredCapabilities.includes("treasury") || optionalCapabilities.includes("treasury");
      const granted = declared && host.capabilities.includes("treasury");
      row.view = {
        treasury: granted ? "granted" : declared ? "unavailable-on-build" : "not-declared",
        scope,
        roles: bytes,
        unavailable: optionalCapabilities.filter((cap) => !host.capabilities.includes(cap)),
        baseline: host.digest(JSON.stringify([manifest, fingerprint, descriptor, script.source])),
      };
      if (granted) eligible.set(record, { scope, script });
      row.public.status = "admitted";
    } catch {
      row.public.status = "refused";
    }
  }
  return { ordinary: ordinaryRecords(records), rows, eligible };
}
