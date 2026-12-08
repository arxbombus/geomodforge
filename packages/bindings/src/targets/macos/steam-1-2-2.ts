import { macBuild, macHeader } from "@geoplanetical-modkit/contracts";
import { bootstrapSelectors } from "./bootstrap-selectors.js";
import { treasurySelectors } from "./treasury-selectors.js";
import { workerBundlePath } from "./worker-paths.js";

export const macRolePaths = {
  asar: "Contents/Resources/app.asar",
  worker: workerBundlePath,
  executable: "Contents/MacOS/Geoplanetical",
  plist: "Contents/Info.plist",
  seal: "Contents/_CodeSignature/CodeResources",
} as const;

export const helperMembers = [
  "electron/simulation-mod-scripts.js",
  "electron/simulation-node-worker.js",
  "electron/simulation-process-manager.js",
  "electron/simulation-process.js",
] as const;

export const macTarget = {
  build: macBuild,
  header: macHeader,
  boot: bootstrapSelectors,
  treasury: treasurySelectors,
};
