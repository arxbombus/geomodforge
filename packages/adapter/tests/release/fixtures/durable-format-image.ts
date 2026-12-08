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
    "c1xcYXBwLmFzYXIiLCJhbGciOiJTSEEyNTYiLCJ2YWx1ZSI6IjI5ZGJhYWEzNGI2ZGU2M2YyNzI1ZWFmNGI2NTFhMGNi",
    "ZGVkNDAxMzVhNmY4MjI3NGJlOTIyZTM0NDM0MDkyODcifV0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
  ].join(""),
  "base64",
);

export const newAsar = Buffer.from(
  [
    "BAAAACQGAAAgBgAAGgYAAHsiZmlsZXMiOnsiZWxlY3Ryb24iOnsiZmlsZXMiOnsibWFpbi5qcyI6eyJzaXplIjo2OSwi",
    "b2Zmc2V0IjoiMTQ5IiwiaW50ZWdyaXR5Ijp7ImFsZ29yaXRobSI6IlNIQTI1NiIsImhhc2giOiJmN2FjYTg5YTk5ODlm",
    "MjYwYTM2N2RkYWNjMWNmMzVlMDAyZTIyMWNhMjkzYmY5ZGI1M2IxZGY1NDgzZmUxMWY2IiwiYmxvY2tTaXplIjo0MTk0",
    "MzA0LCJibG9ja3MiOlsiZjdhY2E4OWE5OTg5ZjI2MGEzNjdkZGFjYzFjZjM1ZTAwMmUyMjFjYTI5M2JmOWRiNTNiMWRm",
    "NTQ4M2ZlMTFmNiJdfX0sInByZWxvYWQuanMiOnsic2l6ZSI6NzUsIm9mZnNldCI6IjIxOCIsImludGVncml0eSI6eyJh",
    "bGdvcml0aG0iOiJTSEEyNTYiLCJoYXNoIjoiYWNmODBiYWVlNDFmMTljYjk1YjMwOTc5YzY0ZjE2NmI5ZGZhNzhmYmJi",
    "MGQzZjY1MWM3OThkMjQxMmZlY2Q0MiIsImJsb2NrU2l6ZSI6NDE5NDMwNCwiYmxvY2tzIjpbImFjZjgwYmFlZTQxZjE5",
    "Y2I5NWIzMDk3OWM2NGYxNjZiOWRmYTc4ZmJiYjBkM2Y2NTFjNzk4ZDI0MTJmZWNkNDIiXX19fX0sInJlbmRlcmVyIjp7",
    "ImZpbGVzIjp7ImFwcC5idW5kbGUuanMiOnsic2l6ZSI6NzksIm9mZnNldCI6IjI5MyIsImludGVncml0eSI6eyJhbGdv",
    "cml0aG0iOiJTSEEyNTYiLCJoYXNoIjoiMzg3MTVjNzQ1NTQ4NGQ4MjI1MWYyOGE4NjE3YTQ2MTkyN2VmNjZmYTkwZWE1",
    "ODk1ZTdlZjE3MGU2YjQ1YzhmNiIsImJsb2NrU2l6ZSI6NDE5NDMwNCwiYmxvY2tzIjpbIjM4NzE1Yzc0NTU0ODRkODIy",
    "NTFmMjhhODYxN2E0NjE5MjdlZjY2ZmE5MGVhNTg5NWU3ZWYxNzBlNmI0NWM4ZjYiXX19LCJzaW11bGF0aW9uLXdvcmtl",
    "ci5idW5kbGUuanMiOnsic2l6ZSI6MTAzLCJ1bnBhY2tlZCI6dHJ1ZSwiaW50ZWdyaXR5Ijp7ImFsZ29yaXRobSI6IlNI",
    "QTI1NiIsImhhc2giOiJjZjNiYmFlOTBiNWM0Y2QwYzk5MTljNTQ3Y2Y2MDcwNmE4ZGUzZDc2Nzg2MzE3NjU2MGJkYmQx",
    "MzYwMDNlZThkIiwiYmxvY2tTaXplIjo0MTk0MzA0LCJibG9ja3MiOlsiY2YzYmJhZTkwYjVjNGNkMGM5OTE5YzU0N2Nm",
    "NjA3MDZhOGRlM2Q3Njc4NjMxNzY1NjBiZGJkMTM2MDAzZWU4ZCJdfX19fSwicGFja2FnZS5qc29uIjp7InNpemUiOjE5",
    "LCJvZmZzZXQiOiIxMjkiLCJpbnRlZ3JpdHkiOnsiYWxnb3JpdGhtIjoiU0hBMjU2IiwiaGFzaCI6Ijg1OTgzZWIyMTJj",
    "OGM3NmE0NWI1ZjBlNmZiMTYzOTcxYWY0YTk1ZjM4NThlMmJjMmJiYmQ2MDZjYjdlZTg4YWQiLCJibG9ja1NpemUiOjQx",
    "OTQzMDQsImJsb2NrcyI6WyI4NTk4M2ViMjEyYzhjNzZhNDViNWYwZTZmYjE2Mzk3MWFmNGE5NWYzODU4ZTJiYzJiYmJk",
    "NjA2Y2I3ZWU4OGFkIl19fSwidW5yZWxhdGVkLnR4dCI6eyJzaXplIjoxLCJvZmZzZXQiOiIxNDgiLCJpbnRlZ3JpdHki",
    "OnsiYWxnb3JpdGhtIjoiU0hBMjU2IiwiaGFzaCI6IjU1OWFlYWQwODI2NGQ1Nzk1ZDM5MDk3MThjZGQwNWFiZDQ5NTcy",
    "ZTg0ZmU1NTU5MGVlZjMxYTg4YTA4ZmRmZmQiLCJibG9ja1NpemUiOjQxOTQzMDQsImJsb2NrcyI6WyI1NTlhZWFkMDgy",
    "NjRkNTc5NWQzOTA5NzE4Y2RkMDVhYmQ0OTU3MmU4NGZlNTU1OTBlZWYzMWE4OGEwOGZkZmZkIl19fX19AAAvKiBTeW50",
    "aGV0aWMgc2NyaXB0OiBlbGVjdHJvbi9tYWluLmpzICovLyogU3ludGhldGljIHNjcmlwdDogZWxlY3Ryb24vcHJlbG9h",
    "ZC5qcyAqLy8qIFN5bnRoZXRpYyBzY3JpcHQ6IHJlbmRlcmVyL2FwcC5idW5kbGUuanMgKi97InZlcnNpb24iOiIwLjAu",
    "MSJ9QS8qIFN5bnRoZXRpYyBzY3JpcHQ6IGVsZWN0cm9uL21haW4uanMgKi8KLyogZ2VvbW9kZm9yZ2Utc3RhZ2UtbWFp",
    "biAqLy8qIFN5bnRoZXRpYyBzY3JpcHQ6IGVsZWN0cm9uL3ByZWxvYWQuanMgKi8KLyogZ2VvbW9kZm9yZ2Utc3RhZ2Ut",
    "cHJlbG9hZCAqLy8qIFN5bnRoZXRpYyBzY3JpcHQ6IHJlbmRlcmVyL2FwcC5idW5kbGUuanMgKi8KLyogZ2VvbW9kZm9y",
    "Z2Utc3RhZ2UtcmVuZGVyZXIgKi8=",
  ].join(""),
  "base64",
);

export const newMacExecutable = Buffer.from("signed executable");
export const newMacSeal = Buffer.from("new seal");
export const newMacPlist = Buffer.from(
  "<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict><key>algorithm</key><string>SHA256</string><key>hash</key><string>29dbaaa34b6de63f2725eaf4b651a0cbded40135a6f82274be922e3443409287</string>",
);
export const newWorker = (original: Buffer) =>
  Buffer.concat([original, Buffer.from("\n/* geomodforge-worker-stage-placeholder */")]);
