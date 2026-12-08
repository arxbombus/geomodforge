import { capabilityId } from "@geomodforge/contracts";
import type { inventoryRecord, nativeScript } from "../../shared/inventory-record.js";
import { type launchGrant, launchGrantKey } from "../../shared/launch-grant.js";
import type { scope } from "../../shared/launch-record.js";

export type workerGrant = { scope: scope; script: nativeScript };

export function workerSupplier(
  inventory: readonly inventoryRecord[],
  grants: ReadonlyMap<inventoryRecord, workerGrant>,
  approved: (scope: scope) => boolean,
  newId: () => string,
) {
  return () => {
    let connectionId: string | undefined;
    const records: nativeScript[] = [];
    for (const row of inventory) {
      if (row.ordinary) {
        records.push(row.ordinary);
        continue;
      }
      const issued = grants.get(row);
      if (!issued || !approved(issued.scope)) continue;
      const { script } = issued;
      connectionId ??= newId();
      const grant: launchGrant = {
        modId: script.modId,
        modVersion: script.version,
        capability: capabilityId.treasury,
        connectionId,
      };
      records.push({
        ...script,
        data: { ...script.data, [launchGrantKey]: JSON.stringify(grant) },
      });
    }
    return records;
  };
}
