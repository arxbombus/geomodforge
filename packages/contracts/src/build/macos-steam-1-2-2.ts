import { gameArch, type gameBuildKey, gamePlatform, gameStore, pristineRole } from "./identity.js";

export const macBuild = {
  keyVersion: 1,
  gameVersion: "1.2.2",
  store: { kind: gameStore.steam, appId: "940230", buildId: "27160664" },
  target: { platform: gamePlatform.macOS, arch: gameArch.arm64 },
  pristine: {
    [pristineRole.asar]: {
      sizeBytes: 3923638103,
      sha256: "02e8bc30a01ae5ba05caa354091ddd1d5aa9fb07dd8b2436dfd5c6e5643328c1",
    },
    [pristineRole.worker]: {
      sizeBytes: 21630123,
      sha256: "892ef576f8bc0912ec7376657e8d61e5fcdc1dd406c2b23e1813d09a07a212df",
    },
    [pristineRole.executable]: {
      sizeBytes: 53504,
      sha256: "b0ae89c615b199ac8042c5e6c6ac998e46d3891cb925601de873633c688989ce",
    },
    [pristineRole.plist]: {
      sizeBytes: 3862,
      sha256: "36597a947ed34e66303de7644b6fb580960e6de100417a08d786c858ac97d864",
    },
    [pristineRole.seal]: {
      sizeBytes: 21320,
      sha256: "0ae2e5fdeb6f46b577d4ba5bcbd5fdea288ffe5f7e68ca44b7dc9c30b180b4d0",
    },
  },
} as const satisfies gameBuildKey;
export const macManifestName = `appmanifest_${macBuild.store.appId}.acf`;
export const macHeader = "23a82225dba6af5b36839130daeff527bcf4048c30836b01e5254b9f08d16fa5";

export const macWorkerBasename = "simulation-worker.bundle.js";

export const macMember = {
  manifest: "package.json",
  main: "electron/main.js",
  preload: "electron/preload.js",
  protocol: "electron/mods/mod-protocol.js",
  scanner: "electron/mods/mod-scanner.js",
  registry: "electron/mods/mod-registry.js",
  renderer: "renderer/app.bundle.js",
  page: "renderer/index.html",
  [pristineRole.worker]: `renderer/${macWorkerBasename}`,
  modScripts: "electron/simulation-mod-scripts.js",
  nodeWorker: "electron/simulation-node-worker.js",
  processManager: "electron/simulation-process-manager.js",
  process: "electron/simulation-process.js",
} as const;

export const asarBasename = "app.asar";
const resources = "Contents/Resources";
export const macRolePaths = {
  [pristineRole.asar]: `${resources}/${asarBasename}`,
  [pristineRole.worker]: `${resources}/${asarBasename}.unpacked/${macMember.worker}`,
  [pristineRole.executable]: "Contents/MacOS/Geoplanetical",
  [pristineRole.plist]: "Contents/Info.plist",
  [pristineRole.seal]: "Contents/_CodeSignature/CodeResources",
} as const;
export const macUnpackedPrefix = `${resources}/${asarBasename}.unpacked/`;

export const helperMembers = [
  macMember.modScripts,
  macMember.nodeWorker,
  macMember.processManager,
  macMember.process,
] as const;
