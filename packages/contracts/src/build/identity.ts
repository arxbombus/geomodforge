export const gamePlatform = { macOS: "darwin" } as const;
export const gameArch = { arm64: "arm64" } as const;
export const gameStore = { steam: "steam" } as const;

export type byteFingerprint = { sizeBytes: number; sha256: string };
export type platformTarget = { platform: typeof gamePlatform.macOS; arch: typeof gameArch.arm64 };
export const pristineRole = {
  asar: "asar",
  worker: "worker",
  executable: "executable",
  plist: "plist",
  seal: "seal",
} as const;
export type pristineRole = (typeof pristineRole)[keyof typeof pristineRole];
export type gameBuildKey = {
  keyVersion: 1;
  gameVersion: string;
  store: { kind: typeof gameStore.steam; appId: string; buildId: string };
  target: platformTarget;
  pristine: Readonly<Record<pristineRole, byteFingerprint>>;
};
