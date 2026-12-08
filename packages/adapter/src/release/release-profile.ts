import type { gameArch, gamePlatform } from "@geomodforge/contracts";
import { asarBasename, macMember } from "@geomodforge/contracts";
import { asarAlgorithm } from "./binding-sources.ts";

type fileFingerprint = {
  path: string;
  sizeBytes: number;
  sha256: string;
};

export type releaseProfile = {
  adapter: { id: string; version: number };
  gameVersion: string;
  platform: "win32" | typeof gamePlatform.macOS;
  arch: "x64" | typeof gameArch.arm64;
  steam: {
    appId: string;
    buildId: string;
    manifest: fileFingerprint;
  };
  executable: fileFingerprint & { peMachine: number };
  asar: fileFingerprint & { headerJsonSha256: string };
  looseWorker: fileFingerprint;
  bundle?: {
    path: string;
    plist: fileFingerprint;
    seal: fileFingerprint;
    installDirectory: string;
  };
  archiveIntegrity: {
    resourceType: string;
    resourceName: string;
    languageId: number;
    archivePath: string;
    algorithm: typeof asarAlgorithm.sha256;
    value: string;
  };
  embeddedVersions: {
    electron: string | null;
    chromium: string | null;
    node: string | null;
  };
};

export const supportedRelease = {
  adapter: { id: "geoplanetical-win32-x64", version: 1 },
  gameVersion: "1.2.2",
  platform: "win32",
  arch: "x64",
  steam: {
    appId: "940230",
    buildId: "27160664",
    manifest: {
      path: "appmanifest_940230.acf",
      sizeBytes: 916,
      sha256: "285e11f6156ef1b94b69eb0e89267934632b58a69ed57487455ca94645ac625e",
    },
  },
  executable: {
    path: "Geoplanetical.exe",
    peMachine: 0x8664,
    sizeBytes: 235577856,
    sha256: "d4e469d7760a67d567ddcd44871ada8c16bac317ccce0ed8807089a12ef47b0d",
  },
  asar: {
    path: `resources/${asarBasename}`,
    sizeBytes: 3913000359,
    sha256: "c6bd52d19836643c27fc5ba644751fc3ed8c1dffa331d0c2caf46f7441fbcb60",
    headerJsonSha256: "aed271a2cf3c1cd585aa9fc597c8e7f1dc721a46feb0b17825ad59742fd74fb4",
  },
  looseWorker: {
    path: `resources/${asarBasename}.unpacked/${macMember.worker}`,
    sizeBytes: 21630124,
    sha256: "d9025bbe8d48a6600d1fd2c1bcb6e90f6e2fdf9055282cb46d947089d49391da",
  },
  archiveIntegrity: {
    resourceType: "INTEGRITY",
    resourceName: "ELECTRONASAR",
    languageId: 1033,
    archivePath: `resources\\${asarBasename}`,
    algorithm: asarAlgorithm.sha256,
    value: "aed271a2cf3c1cd585aa9fc597c8e7f1dc721a46feb0b17825ad59742fd74fb4",
  },
  embeddedVersions: { electron: "42.11.18", chromium: "148.0.7778.280", node: "24.19.0" },
} as const satisfies releaseProfile;
