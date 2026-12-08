import { labelFor } from "../shared/build-label.js";
import { ordinaryRecords } from "../shared/inventory-record.js";
import { decideLaunch } from "./admission/launch.js";
import type { nativeConsent } from "./admission/renderer-consent.js";
import { workerSupplier } from "./admission/worker-grants.js";
import { captureInventory, type nativeHost } from "./native-inventory/inventory.js";
import { applyPresentation } from "./native-inventory/presentation.js";
import { resourceHost } from "./resource-host/resource-host.js";

export { nativeConsent } from "./admission/renderer-consent.js";

export const label = labelFor("main");

type environment = Omit<Parameters<typeof decideLaunch>[1], "approved" | "newHandle"> &
  Omit<Parameters<typeof resourceHost>[1], "persist" | "withdraw" | "confirm"> & {
    consent: ReturnType<typeof nativeConsent>;
  };

export async function start(host: nativeHost, environment: environment) {
  const { consent } = environment;
  const inventory = captureInventory(host);
  const decision = await decideLaunch(inventory, {
    ...environment,
    approved: consent.approved,
    newHandle: environment.newId,
  });
  applyPresentation(
    host.snapshot,
    new Set(
      decision.rows
        .filter(({ public: row }) => row.status !== "admitted")
        .map(({ public: row }) => row.id),
    ),
  );
  return {
    ordinary: decision.ordinary,
    supply: workerSupplier(inventory, decision.eligible, consent.approved, environment.newId),
    resources: resourceHost(decision.rows, {
      ...environment,
      confirm: consent.confirm,
      persist: consent.update,
      withdraw: (handle) => {
        const scope = decision.rows.find(({ public: row }) => row.handle === handle)?.scope;
        for (const [record, grant] of decision.eligible)
          if (scope === grant.scope) decision.eligible.delete(record);
      },
    }),
  };
}

export function ordinaryScripts(host: nativeHost) {
  const inventory = captureInventory(host);
  applyPresentation(
    host.snapshot,
    new Set(inventory.filter((row) => row.reserved).map((row) => row.id)),
  );
  return ordinaryRecords(inventory);
}

export { pairingFeed } from "./resource-host/pairing-feed.js";
export { bindWindow } from "./resource-host/window.js";
