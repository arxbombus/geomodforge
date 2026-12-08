import { gameArch, gamePlatform } from "@geomodforge/contracts";
import * as macos from "./macos/observe.js";

export function selectPlatform() {
  if (process.platform === gamePlatform.macOS && process.arch === gameArch.arm64) return macos;
}
