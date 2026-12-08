import { test } from "vitest";

export const macos = test.runIf(process.platform === "darwin");
export const macosArm64 = test.runIf(process.platform === "darwin" && process.arch === "arm64");
export const windows = test.runIf(process.platform === "win32");
