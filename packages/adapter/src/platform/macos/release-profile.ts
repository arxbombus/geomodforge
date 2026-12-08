import { macBuild, macHeader } from "@geoplanetical-modkit/contracts";
import { type releaseProfile, supportedRelease } from "../../release/release-profile.ts";

const bundlePath = "Geoplanetical.app";

export const macRelease = {
  ...supportedRelease,
  adapter: { id: "geoplanetical-darwin-arm64", version: 1 },
  ...macBuild.target,
  gameVersion: macBuild.gameVersion,
  steam: {
    ...supportedRelease.steam,
    appId: macBuild.store.appId,
    buildId: macBuild.store.buildId,
  },
  executable: {
    path: `${bundlePath}/Contents/MacOS/Geoplanetical`,
    peMachine: 0,
    ...macBuild.pristine.executable,
  },
  asar: {
    path: `${bundlePath}/Contents/Resources/app.asar`,
    ...macBuild.pristine.asar,
    headerJsonSha256: macHeader,
  },
  looseWorker: {
    path: `${bundlePath}/Contents/Resources/app.asar.unpacked/renderer/simulation-worker.bundle.js`,
    ...macBuild.pristine.worker,
  },
  bundle: {
    path: bundlePath,
    installDirectory: "Geoplanetical",
    plist: {
      path: `${bundlePath}/Contents/Info.plist`,
      ...macBuild.pristine.plist,
    },
    seal: {
      path: `${bundlePath}/Contents/_CodeSignature/CodeResources`,
      ...macBuild.pristine.seal,
    },
  },
} as const satisfies releaseProfile;
