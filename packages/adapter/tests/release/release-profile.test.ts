import { expect, test } from "vitest";
import { supportedRelease } from "../../src/release/release-profile.ts";

test("identifies the supported Windows Steam specimen", () => {
  expect(supportedRelease).toMatchObject({
    gameVersion: "1.2.2",
    platform: "win32",
    arch: "x64",
    steam: { appId: "940230", buildId: "27160664" },
    executable: { peMachine: 0x8664 },
  });

  const { executable, asar, looseWorker, steam, archiveIntegrity } = supportedRelease;
  for (const [file, path, sizeBytes, sha256] of [
    [
      executable,
      "Geoplanetical.exe",
      235577856,
      "d4e469d7760a67d567ddcd44871ada8c16bac317ccce0ed8807089a12ef47b0d",
    ],
    [
      asar,
      "resources/app.asar",
      3913000359,
      "c6bd52d19836643c27fc5ba644751fc3ed8c1dffa331d0c2caf46f7441fbcb60",
    ],
    [
      looseWorker,
      "resources/app.asar.unpacked/renderer/simulation-worker.bundle.js",
      21630124,
      "d9025bbe8d48a6600d1fd2c1bcb6e90f6e2fdf9055282cb46d947089d49391da",
    ],
    [
      steam.manifest,
      "appmanifest_940230.acf",
      916,
      "285e11f6156ef1b94b69eb0e89267934632b58a69ed57487455ca94645ac625e",
    ],
  ] as const) {
    expect(file).toMatchObject({
      path,
      sizeBytes,
      sha256,
    });
  }

  expect(asar.headerJsonSha256).toBe(
    "aed271a2cf3c1cd585aa9fc597c8e7f1dc721a46feb0b17825ad59742fd74fb4",
  );
  expect(archiveIntegrity).toEqual({
    resourceType: "INTEGRITY",
    resourceName: "ELECTRONASAR",
    languageId: 1033,
    archivePath: "resources\\app.asar",
    algorithm: "SHA256",
    value: asar.headerJsonSha256,
  });
  expect(supportedRelease.embeddedVersions).toEqual({
    electron: "42.11.18",
    chromium: "148.0.7778.280",
    node: "24.19.0",
  });
});
