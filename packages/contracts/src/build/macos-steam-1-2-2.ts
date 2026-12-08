import type { gameBuildKey } from "./identity.js";

export const macBuild = {
  keyVersion: 1,
  gameVersion: "1.2.2",
  store: { kind: "steam", appId: "940230", buildId: "27160664" },
  target: { platform: "darwin", arch: "arm64" },
  pristine: {
    asar: {
      sizeBytes: 3923638103,
      sha256: "02e8bc30a01ae5ba05caa354091ddd1d5aa9fb07dd8b2436dfd5c6e5643328c1",
    },
    worker: {
      sizeBytes: 21630123,
      sha256: "892ef576f8bc0912ec7376657e8d61e5fcdc1dd406c2b23e1813d09a07a212df",
    },
    executable: {
      sizeBytes: 53504,
      sha256: "b0ae89c615b199ac8042c5e6c6ac998e46d3891cb925601de873633c688989ce",
    },
    plist: {
      sizeBytes: 3862,
      sha256: "36597a947ed34e66303de7644b6fb580960e6de100417a08d786c858ac97d864",
    },
    seal: {
      sizeBytes: 21320,
      sha256: "0ae2e5fdeb6f46b577d4ba5bcbd5fdea288ffe5f7e68ca44b7dc9c30b180b4d0",
    },
  },
} as const satisfies gameBuildKey;
export const macHeader = "23a82225dba6af5b36839130daeff527bcf4048c30836b01e5254b9f08d16fa5";
