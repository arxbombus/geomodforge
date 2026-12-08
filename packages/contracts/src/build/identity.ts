export type byteFingerprint = { sizeBytes: number; sha256: string };
export type platformTarget = { platform: "darwin"; arch: "arm64" };
export type pristineRole = "asar" | "worker" | "executable" | "plist" | "seal";
export type gameBuildKey = {
  keyVersion: 1;
  gameVersion: string;
  store: { kind: "steam"; appId: string; buildId: string };
  target: platformTarget;
  pristine: Readonly<Record<pristineRole, byteFingerprint>>;
};
