import { gameArch, gamePlatform } from "@geomodforge/contracts";
import { supportedRelease } from "../release/release-profile.ts";
import { discoverSteamTarget } from "./macos/discover-target.ts";
import { inspectGameState as inspectMacGameState } from "./macos/game-state.ts";
import { macRelease } from "./macos/release-profile.ts";
import { inspectGameState } from "./windows/game-state.ts";

export function selectInstallPlatform() {
  if (process.platform === "win32") return { inspectGameState, profile: supportedRelease };
  if (process.platform === gamePlatform.macOS && process.arch === gameArch.arm64) {
    return { inspectGameState: inspectMacGameState, profile: macRelease, discoverSteamTarget };
  }
}
