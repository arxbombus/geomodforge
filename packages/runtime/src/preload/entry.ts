import { labelFor } from "../shared/build-label.js";
import type { hostBridge as exposedBridge } from "../shared/generation-wire.js";
import { hostBridge, type ipcPort } from "./host-bridge/host-bridge.js";

export const label = labelFor("preload");

export function install(
  bridge: { exposeInMainWorld(name: string, api: exposedBridge): void },
  ipc: ipcPort,
) {
  bridge.exposeInMainWorld("geomodforge", hostBridge(ipc));
}
