import { type releaseProfile, supportedRelease } from "../../release/release-profile.ts";

const bundlePath = "Geoplanetical.app";

export const macRelease = {
  ...supportedRelease,
  adapter: { id: "geoplanetical-darwin-arm64", version: 1 },
  platform: "darwin",
  arch: "arm64",
  executable: {
    path: `${bundlePath}/Contents/MacOS/Geoplanetical`,
    peMachine: 0,
    sizeBytes: 53504,
    sha256: "b0ae89c615b199ac8042c5e6c6ac998e46d3891cb925601de873633c688989ce",
  },
  asar: {
    path: `${bundlePath}/Contents/Resources/app.asar`,
    sizeBytes: 3923638103,
    sha256: "02e8bc30a01ae5ba05caa354091ddd1d5aa9fb07dd8b2436dfd5c6e5643328c1",
    headerJsonSha256: "23a82225dba6af5b36839130daeff527bcf4048c30836b01e5254b9f08d16fa5",
  },
  looseWorker: {
    path: `${bundlePath}/Contents/Resources/app.asar.unpacked/renderer/simulation-worker.bundle.js`,
    sizeBytes: 21630123,
    sha256: "892ef576f8bc0912ec7376657e8d61e5fcdc1dd406c2b23e1813d09a07a212df",
  },
  bundle: {
    path: bundlePath,
    installDirectory: "Geoplanetical",
    plist: {
      path: `${bundlePath}/Contents/Info.plist`,
      sizeBytes: 3862,
      sha256: "36597a947ed34e66303de7644b6fb580960e6de100417a08d786c858ac97d864",
    },
    seal: {
      path: `${bundlePath}/Contents/_CodeSignature/CodeResources`,
      sizeBytes: 21320,
      sha256: "0ae2e5fdeb6f46b577d4ba5bcbd5fdea288ffe5f7e68ca44b7dc9c30b180b4d0",
    },
  },
} as const satisfies releaseProfile;
