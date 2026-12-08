import type { preloadApi } from "@geomodforge/contracts";
import { realmId, rendererBridgeKey } from "@geomodforge/contracts";
import { labelFor } from "../shared/build-label.js";
import type { hostBridge as exposedBridge } from "../shared/generation-wire.js";
import { hostBridge, type ipcPort } from "./host-bridge/host-bridge.js";

export const label = labelFor(realmId.preload);

export function install(
  bridge: { exposeInMainWorld(name: string, api: exposedBridge): void },
  ipc: ipcPort,
) {
  bridge.exposeInMainWorld(rendererBridgeKey, hostBridge(ipc));
}

export type preloadApiContract = Pick<typeof import("./entry.js"), preloadApi>;
