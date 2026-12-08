import { labelFor } from "../shared/build-label.js";
import { ordinaryRecords } from "../shared/inventory-record.js";
import { decideLaunch } from "./admission/launch.js";
import type { nativeConsent } from "./admission/renderer-consent.js";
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
  const decision = await decideLaunch(captureInventory(host), {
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
    resources: resourceHost(decision.rows, {
      ...environment,
      confirm: consent.confirm,
      persist: consent.update,
      withdraw: (handle) => {
        decision.eligible.delete(handle);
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
