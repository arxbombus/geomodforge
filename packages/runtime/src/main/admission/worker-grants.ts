import { capabilityId, qualificationSignal } from "@geomodforge/contracts";
import type { inventoryRecord, nativeScript } from "../../shared/inventory-record.js";
import { type launchGrant, launchGrantKey } from "../../shared/launch-grant.js";
import type { scope } from "../../shared/launch-record.js";

export type workerGrant = { scope: scope; script: nativeScript };

export function workerSupplier(
  inventory: readonly inventoryRecord[],
  grants: ReadonlyMap<inventoryRecord, workerGrant>,
  approved: (scope: scope) => boolean,
  newId: () => string,
  observe?: (record: qualificationSignal) => void,
) {
  return () => {
    let connectionId: string | undefined;
    const records: nativeScript[] = [];
    const owners: string[] = [];
    for (const row of inventory) {
      if (row.ordinary) {
        records.push(row.ordinary);
        continue;
      }
      const issued = grants.get(row);
      if (!issued || !approved(issued.scope)) continue;
      const { script } = issued;
      connectionId ??= newId();
      if (observe) owners.push(script.modId);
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
    observe?.({
      kind: qualificationSignal.supply,
      connectionId: connectionId ?? null,
      owners,
    });
    return records;
  };
}
