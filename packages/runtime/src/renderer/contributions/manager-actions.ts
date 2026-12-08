import type { hostBridge } from "../../shared/generation-wire.js";

export async function managerActions(bridge: hostBridge) {
  return (await bridge.list()).map((row) => ({
    ...row,
    approve: () => bridge.approve(row.handle),
    withdraw: () => bridge.withdraw(row.handle),
  }));
}
