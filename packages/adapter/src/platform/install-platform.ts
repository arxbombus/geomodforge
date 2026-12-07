import { inspectGameState } from "./windows/game-state.ts";

type installPlatform = { inspectGameState: typeof inspectGameState };

export function selectInstallPlatform(): installPlatform | undefined {
  return process.platform === "win32" ? { inspectGameState } : undefined;
}
