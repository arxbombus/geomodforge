import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { macRelease } from "../../../src/platform/macos/release-profile.ts";
import { sha256 } from "../../../src/release/binding-sources.ts";
import { fixture } from "./preflight-image.ts";

export async function createMacInstallImage(root: string, steamApps?: string) {
  const gameRoot = steamApps ? join(steamApps, "common", "Geoplanetical") : join(root, "game");
  const manifestPath = steamApps
    ? join(steamApps, "appmanifest_940230.acf")
    : join(root, "manifest.acf");
  const appId = steamApps ? "940230" : "1";
  const { profile: generated } = await fixture({ gameRoot, manifestPath });
  const fingerprint = (path: string, bytes: Buffer) => ({
    path,
    sha256: sha256(bytes),
    sizeBytes: bytes.length,
  });
  const executable = Buffer.alloc(32);
  executable.writeUInt32LE(0xfeedfacf);
  executable.writeUInt32LE(0x0100000c, 4);
  const plist = Buffer.from(
    `<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict><key>algorithm</key><string>SHA256</string><key>hash</key><string>${generated.asar.headerJsonSha256}</string>`,
  );
  const seal = Buffer.from("original seal");
  const profile = {
    ...macRelease,
    steam: { ...generated.steam, appId },
    gameVersion: generated.gameVersion,
    executable: {
      ...macRelease.executable,
      ...fingerprint(macRelease.executable.path, executable),
    },
    asar: { ...generated.asar, path: macRelease.asar.path },
    looseWorker: { ...generated.looseWorker, path: macRelease.looseWorker.path },
    bundle: {
      ...macRelease.bundle,
      plist: fingerprint(macRelease.bundle.plist.path, plist),
      seal: fingerprint(macRelease.bundle.seal.path, seal),
    },
  };
  const bundle = join(gameRoot, profile.bundle.path);
  const manifest = `"AppState" { "appid" "${appId}" "buildid" "2" "installdir" "Geoplanetical" }`;
  await writeFile(manifestPath, manifest);
  const files = [
    [profile.executable.path, executable],
    [profile.asar.path, await readFile(join(gameRoot, generated.asar.path))],
    [profile.looseWorker.path, await readFile(join(gameRoot, generated.looseWorker.path))],
    [profile.bundle.plist.path, plist],
    [profile.bundle.seal.path, seal],
  ] as const;
  for (const [member, bytes] of files) {
    const path = join(gameRoot, member);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { mode: member === profile.executable.path ? 0o751 : 0o640 });
  }
  return { bundle, files, gameRoot, manifestPath, profile };
}

export const newWindowsExecutable = Buffer.from(
  [
    "TVoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAFBFAABk",
    "hgEAAAAAAAAAAAAAAAAAiAAAAAsCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAAAAAAAAAAA",
    "AAAAAAAAAAAAABAAAAACAAAAAAAAAAAAAAAAAAAAEAAAAAIAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAYAAAgBgAAIAAAAAAAAAAAAAAAAABAAAA",
    "gAAAgDAAAIAAAAAAAAAAAAAAAAAAAAEACQQAAEgAAACgEAAAegAAAAAAAAAAAAAAAAAAAAAAAAAJAEkATgBUAEUARwBS",
    "AEkAVABZAAAAAAAAAAAAAAAAAAwARQBMAEUAQwBUAFIATwBOAEEAUwBBAFIAAAAAAAAAW3siZmlsZSI6InJlc291cmNl",
    "c1xcYXBwLmFzYXIiLCJhbGciOiJTSEEyNTYiLCJ2YWx1ZSI6ImZjMDZiMTg0OTBlMjA3NDMzNTVhMTg2NDE4ZTYwY2M4",
    "MDM2ZTRiNjRkOWQzOTk0MmU0NDU3MzZiNGNjYmI5ZmUifV0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
  ].join(""),
  "base64",
);

export const newAsar = Buffer.from(
  [
    "BAAAACQGAAAgBgAAGgYAAHsiZmlsZXMiOnsiZWxlY3Ryb24iOnsiZmlsZXMiOnsibWFpbi5qcyI6eyJzaXplIjo2Nywi",
    "b2Zmc2V0IjoiMTQ5IiwiaW50ZWdyaXR5Ijp7ImFsZ29yaXRobSI6IlNIQTI1NiIsImhhc2giOiJhZDY2OWU3OGI5ZDlk",
    "ZDcyODI1ZTQ5MzYyMjU4YWQ0MDg2YmRkMDFkMDU5MjE5MzljYTc0YTAxYWZjMTRkYTU1IiwiYmxvY2tTaXplIjo0MTk0",
    "MzA0LCJibG9ja3MiOlsiYWQ2NjllNzhiOWQ5ZGQ3MjgyNWU0OTM2MjI1OGFkNDA4NmJkZDAxZDA1OTIxOTM5Y2E3NGEw",
    "MWFmYzE0ZGE1NSJdfX0sInByZWxvYWQuanMiOnsic2l6ZSI6NzMsIm9mZnNldCI6IjIxNiIsImludGVncml0eSI6eyJh",
    "bGdvcml0aG0iOiJTSEEyNTYiLCJoYXNoIjoiMTVkY2JmYzEyMDQwMzQ4M2M0YmU4ZWVhYjcyYjM5NTdiYTk4MDc4YTc5",
    "NTk5ODk5MTg3ODMwMWE1MWIwODgwZiIsImJsb2NrU2l6ZSI6NDE5NDMwNCwiYmxvY2tzIjpbIjE1ZGNiZmMxMjA0MDM0",
    "ODNjNGJlOGVlYWI3MmIzOTU3YmE5ODA3OGE3OTU5OTg5OTE4NzgzMDFhNTFiMDg4MGYiXX19fX0sInJlbmRlcmVyIjp7",
    "ImZpbGVzIjp7ImFwcC5idW5kbGUuanMiOnsic2l6ZSI6NzcsIm9mZnNldCI6IjI4OSIsImludGVncml0eSI6eyJhbGdv",
    "cml0aG0iOiJTSEEyNTYiLCJoYXNoIjoiMWYxY2IwMDNkZWIwOTAyYTQ1YTNkZWNhMjk2YzE5MjNmMDU1NDU2YWRkZDZk",
    "MjIxODM1YjkxMjk3MGU1NTI1MCIsImJsb2NrU2l6ZSI6NDE5NDMwNCwiYmxvY2tzIjpbIjFmMWNiMDAzZGViMDkwMmE0",
    "NWEzZGVjYTI5NmMxOTIzZjA1NTQ1NmFkZGQ2ZDIyMTgzNWI5MTI5NzBlNTUyNTAiXX19LCJzaW11bGF0aW9uLXdvcmtl",
    "ci5idW5kbGUuanMiOnsic2l6ZSI6MTAxLCJ1bnBhY2tlZCI6dHJ1ZSwiaW50ZWdyaXR5Ijp7ImFsZ29yaXRobSI6IlNI",
    "QTI1NiIsImhhc2giOiI0Njc2ZmQ4Y2Q2ZjMwZjFkYzRlYzcyMTEwNDM3NzQ3ZjcyMTdlMTdmYjJjZmY2YTJjOWU4ZWM1",
    "YTRjNWIzMjIxIiwiYmxvY2tTaXplIjo0MTk0MzA0LCJibG9ja3MiOlsiNDY3NmZkOGNkNmYzMGYxZGM0ZWM3MjExMDQz",
    "Nzc0N2Y3MjE3ZTE3ZmIyY2ZmNmEyYzllOGVjNWE0YzViMzIyMSJdfX19fSwicGFja2FnZS5qc29uIjp7InNpemUiOjE5",
    "LCJvZmZzZXQiOiIxMjkiLCJpbnRlZ3JpdHkiOnsiYWxnb3JpdGhtIjoiU0hBMjU2IiwiaGFzaCI6Ijg1OTgzZWIyMTJj",
    "OGM3NmE0NWI1ZjBlNmZiMTYzOTcxYWY0YTk1ZjM4NThlMmJjMmJiYmQ2MDZjYjdlZTg4YWQiLCJibG9ja1NpemUiOjQx",
    "OTQzMDQsImJsb2NrcyI6WyI4NTk4M2ViMjEyYzhjNzZhNDViNWYwZTZmYjE2Mzk3MWFmNGE5NWYzODU4ZTJiYzJiYmJk",
    "NjA2Y2I3ZWU4OGFkIl19fSwidW5yZWxhdGVkLnR4dCI6eyJzaXplIjoxLCJvZmZzZXQiOiIxNDgiLCJpbnRlZ3JpdHki",
    "OnsiYWxnb3JpdGhtIjoiU0hBMjU2IiwiaGFzaCI6IjU1OWFlYWQwODI2NGQ1Nzk1ZDM5MDk3MThjZGQwNWFiZDQ5NTcy",
    "ZTg0ZmU1NTU5MGVlZjMxYTg4YTA4ZmRmZmQiLCJibG9ja1NpemUiOjQxOTQzMDQsImJsb2NrcyI6WyI1NTlhZWFkMDgy",
    "NjRkNTc5NWQzOTA5NzE4Y2RkMDVhYmQ0OTU3MmU4NGZlNTU1OTBlZWYzMWE4OGEwOGZkZmZkIl19fX19AAAvKiBTeW50",
    "aGV0aWMgc2NyaXB0OiBlbGVjdHJvbi9tYWluLmpzICovLyogU3ludGhldGljIHNjcmlwdDogZWxlY3Ryb24vcHJlbG9h",
    "ZC5qcyAqLy8qIFN5bnRoZXRpYyBzY3JpcHQ6IHJlbmRlcmVyL2FwcC5idW5kbGUuanMgKi97InZlcnNpb24iOiIwLjAu",
    "MSJ9QS8qIFN5bnRoZXRpYyBzY3JpcHQ6IGVsZWN0cm9uL21haW4uanMgKi8KLyogZ2VvbW9ka2l0LXN0YWdlLW1haW4g",
    "Ki8vKiBTeW50aGV0aWMgc2NyaXB0OiBlbGVjdHJvbi9wcmVsb2FkLmpzICovCi8qIGdlb21vZGtpdC1zdGFnZS1wcmVs",
    "b2FkICovLyogU3ludGhldGljIHNjcmlwdDogcmVuZGVyZXIvYXBwLmJ1bmRsZS5qcyAqLwovKiBnZW9tb2RraXQtc3Rh",
    "Z2UtcmVuZGVyZXIgKi8=",
  ].join(""),
  "base64",
);

export const newMacExecutable = Buffer.from("signed executable");
export const newMacSeal = Buffer.from("new seal");
export const newMacPlist = Buffer.from(
  "<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict><key>algorithm</key><string>SHA256</string><key>hash</key><string>fc06b18490e20743355a186418e60cc8036e4b64d9d39942e445736b4ccbb9fe</string>",
);
export const newWorker = (original: Buffer) =>
  Buffer.concat([original, Buffer.from("\n/* geomodkit-worker-stage-placeholder */")]);
