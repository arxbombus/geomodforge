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
    "TVoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAFBFAABkhgEA",
    "AAAAAAAAAAAAAAAAiAAAAAsCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAAAAAAAAAAAAAAAAAAAAAAA",
    "ABAAAAACAAAAAAAAAAAAAAAAAAAAEAAAAAIAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAYAAAgBgAAIAAAAAAAAAAAAAAAAABAAAAgAAAgDAAAIAAAAAAAAAAAAAAAAAAAAEA",
    "CQQAAEgAAACgEAAAegAAAAAAAAAAAAAAAAAAAAAAAAAJAEkATgBUAEUARwBSAEkAVABZAAAAAAAAAAAAAAAAAAwARQBMAEUA",
    "QwBUAFIATwBOAEEAUwBBAFIAAAAAAAAAW3siZmlsZSI6InJlc291cmNlc1xcYXBwLmFzYXIiLCJhbGciOiJTSEEyNTYiLCJ2",
    "YWx1ZSI6IjNiYTNmOGM3ZDY5N2I3Mjc2MDExNmQ5YTYwMzI3NTZmNjc1NWQ2ZTI4ZTZkMjZiMGRmMjEzMzVhZGRhNzdjZmQi",
    "fV0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAA==",
  ].join(""),
  "base64",
);

export const newAsar = Buffer.from(
  [
    "BAAAACwGAAAoBgAAIwYAAHsiZmlsZXMiOnsiZWxlY3Ryb24iOnsiZmlsZXMiOnsibWFpbi5qcyI6eyJzaXplIjozMzUsIm9m",
    "ZnNldCI6IjExNTYiLCJpbnRlZ3JpdHkiOnsiYWxnb3JpdGhtIjoiU0hBMjU2IiwiaGFzaCI6IjFmNGZkODI5NzU5MzM1MTM0",
    "ODJhM2VlMTAyMTBlYTJlNTRlNTRjNmExMjVmMzMyYjljMzVhNzViMDVjZmUxOWIiLCJibG9ja1NpemUiOjQxOTQzMDQsImJs",
    "b2NrcyI6WyIxZjRmZDgyOTc1OTMzNTEzNDgyYTNlZTEwMjEwZWEyZTU0ZTU0YzZhMTI1ZjMzMmI5YzM1YTc1YjA1Y2ZlMTli",
    "Il19fSwicHJlbG9hZC5qcyI6eyJzaXplIjoyMTgsIm9mZnNldCI6IjE0OTEiLCJpbnRlZ3JpdHkiOnsiYWxnb3JpdGhtIjoi",
    "U0hBMjU2IiwiaGFzaCI6IjNmZGRhNWQ3MDk2MDUzZTMwNDQ4MmZiYmUyYjQxODZmYzRmYzZmNjcwMGFlNjUxNDk4NzgwY2Vi",
    "ZjNjYzk4YjkiLCJibG9ja1NpemUiOjQxOTQzMDQsImJsb2NrcyI6WyIzZmRkYTVkNzA5NjA1M2UzMDQ0ODJmYmJlMmI0MTg2",
    "ZmM0ZmM2ZjY3MDBhZTY1MTQ5ODc4MGNlYmYzY2M5OGI5Il19fX19LCJyZW5kZXJlciI6eyJmaWxlcyI6eyJhcHAuYnVuZGxl",
    "LmpzIjp7InNpemUiOjY2OCwib2Zmc2V0IjoiMTcwOSIsImludGVncml0eSI6eyJhbGdvcml0aG0iOiJTSEEyNTYiLCJoYXNo",
    "IjoiN2Y0NmRlZGM0MGY4MTIwNTg1NmQzNzQxNmEwNmU5ZWJkYmRjOTNlYWFjMmE2ZjUyOGQzNDk1ODI3NzJlYjkyNCIsImJs",
    "b2NrU2l6ZSI6NDE5NDMwNCwiYmxvY2tzIjpbIjdmNDZkZWRjNDBmODEyMDU4NTZkMzc0MTZhMDZlOWViZGJkYzkzZWFhYzJh",
    "NmY1MjhkMzQ5NTgyNzcyZWI5MjQiXX19LCJzaW11bGF0aW9uLXdvcmtlci5idW5kbGUuanMiOnsic2l6ZSI6MTA0NCwidW5w",
    "YWNrZWQiOnRydWUsImludGVncml0eSI6eyJhbGdvcml0aG0iOiJTSEEyNTYiLCJoYXNoIjoiYTkwODVmMGM2YTZmZmUxYjU4",
    "ZDVlOTI0MDIxMDk1ODNiNDdhM2E2MTQ3YTc2OWFlMGU5YzM0MThiMGNkYzM2MiIsImJsb2NrU2l6ZSI6NDE5NDMwNCwiYmxv",
    "Y2tzIjpbImE5MDg1ZjBjNmE2ZmZlMWI1OGQ1ZTkyNDAyMTA5NTgzYjQ3YTNhNjE0N2E3NjlhZTBlOWMzNDE4YjBjZGMzNjIi",
    "XX19fX0sInBhY2thZ2UuanNvbiI6eyJzaXplIjoxOSwib2Zmc2V0IjoiMTEzNiIsImludGVncml0eSI6eyJhbGdvcml0aG0i",
    "OiJTSEEyNTYiLCJoYXNoIjoiODU5ODNlYjIxMmM4Yzc2YTQ1YjVmMGU2ZmIxNjM5NzFhZjRhOTVmMzg1OGUyYmMyYmJiZDYw",
    "NmNiN2VlODhhZCIsImJsb2NrU2l6ZSI6NDE5NDMwNCwiYmxvY2tzIjpbIjg1OTgzZWIyMTJjOGM3NmE0NWI1ZjBlNmZiMTYz",
    "OTcxYWY0YTk1ZjM4NThlMmJjMmJiYmQ2MDZjYjdlZTg4YWQiXX19LCJ1bnJlbGF0ZWQudHh0Ijp7InNpemUiOjEsIm9mZnNl",
    "dCI6IjExNTUiLCJpbnRlZ3JpdHkiOnsiYWxnb3JpdGhtIjoiU0hBMjU2IiwiaGFzaCI6IjU1OWFlYWQwODI2NGQ1Nzk1ZDM5",
    "MDk3MThjZGQwNWFiZDQ5NTcyZTg0ZmU1NTU5MGVlZjMxYTg4YTA4ZmRmZmQiLCJibG9ja1NpemUiOjQxOTQzMDQsImJsb2Nr",
    "cyI6WyI1NTlhZWFkMDgyNjRkNTc5NWQzOTA5NzE4Y2RkMDVhYmQ0OTU3MmU4NGZlNTU1OTBlZWYzMWE4OGEwOGZkZmZkIl19",
    "fX19AGlmIChwcmltYXJ5SW5zdGFuY2UpIHsKcmVnaXN0ZXJNb2RTY2hlbWUocHJvdG9jb2wpOwpjb25zdCBnYW1lUGFnZSA9",
    "IHBhdGguam9pbihfX2Rpcm5hbWUsICcuLicsICdyZW5kZXJlcicsICdpbmRleC5odG1sJyk7CiAgd2luLmxvYWRGaWxlKGdh",
    "bWVQYWdlKTsKbW9kU2NyaXB0cyA9IG1vZEhvc3Quc2NyaXB0cyB8fCBPYmplY3QuZnJlZXplKFtdKTsKICBkZXNrdG9wUmVh",
    "ZHkgPSB0cnVlOwogIGNyZWF0ZVdpbmRvdygpOwpwaHlzaWNhbENvcmVzOiAoKSA9PiBwaHlzaWNhbENvcmVzLCBtb2RTY3Jp",
    "cHRzOiAoKSA9PiBtb2RTY3JpcHRzIH0pO2NvbnRleHRCcmlkZ2UuZXhwb3NlSW5NYWluV29ybGQoJ2Rlc2t0b3AnLCB7CiAg",
    "c2ltdWxhdGlvbjoKaXBjUmVuZGVyZXIub24oJ3NpbXVsYXRpb246cG9ydCcsIChldmVudCwgcGF5bG9hZCkgPT4gewogIHdp",
    "bmRvdy5wb3N0TWVzc2FnZSh7IHR5cGU6ICdnZW8tc2ltdWxhdGlvbi1wb3J0JywgaWQ6IHBheWxvYWQuaWQgfSwgJyonLHdp",
    "bmRvdy5fX2dlbz17Z2xvYmU6eGUsd29ybGQ6TnIsdWk6X2UsYXVkaW86bm4scmVjb3JkZXI6WDNhLGRtOkpyLGdldFNpbToo",
    "KT0+SGUKdmFyIG5aPWNsYXNzIGV4dGVuZHMgYVp7Y29uc3RydWN0b3IodD17fSl7bGV0IGE9dC5jbGllbnR8fG5ldyBYWSh0",
    "KTtzdXBlcihhKSx0aGlzLmJvb3RDbGVhbnVwcz1bXX0KYXN5bmMgc3Vic2NyaWJlKHQsYT17fSl7cmV0dXJuIHRoaXMuY2xp",
    "ZW50LnN1YnNjcmliZVZpZXcodCxhLCEwKX1hc3luYyB1bnN1YnNjcmliZSh0KXtyZXR1cm4gdGhpcy5jbGllbnQuc3Vic2Ny",
    "aWJlVmlldyh0LHt9LCExKX1hc3luYyBxdWVyeVZpZXcodCxhPXt9KXtyZXR1cm4gdGhpcy5jbGllbnQudmlld1NuYXBzaG90",
    "KHQsYSl9YXN5bmMgY29tbWFuZCh0LGE9W10pe3JldHVybihhd2FpdCB0aGlzLmNsaWVudC5kb21haW5DYWxsKHQsYSkpLnJl",
    "c3VsdH0KbmF2aWdhdGUoZSx0KXtyZXR1cm4gZT8ua2luZD09PSJtb2R1bGUiJiZWRmUodGhpcyksdGhpcy5fbmF2aWdhdGlv",
    "bi5uYXZpZ2F0ZShlLHQpfSxnb0JhY2soKXtyZXR1cm4gdGhpcy5fbmF2aWdhdGlvbi5iYWNrKCl9CmZ1bmN0aW9uIHNndChl",
    "KXtpZighSGUpcmV0dXJuITE7bGV0IHQ9Q3plKGUsSGUuc3BlZWRJZHgsV28ucHJldmlvdXNTcGVlZCk7eyJ2ZXJzaW9uIjoi",
    "MC4wLjEifUFpZiAocHJpbWFyeUluc3RhbmNlKSB7CnJlZ2lzdGVyTW9kU2NoZW1lKHByb3RvY29sKTsKLyogZ2VvbW9ka2l0",
    "LXN0YWdlLW1haW4gKi9jb25zdCBnYW1lUGFnZSA9IHBhdGguam9pbihfX2Rpcm5hbWUsICcuLicsICdyZW5kZXJlcicsICdp",
    "bmRleC5odG1sJyk7CiAgd2luLmxvYWRGaWxlKGdhbWVQYWdlKTsKbW9kU2NyaXB0cyA9IG1vZEhvc3Quc2NyaXB0cyB8fCBP",
    "YmplY3QuZnJlZXplKFtdKTsKICBkZXNrdG9wUmVhZHkgPSB0cnVlOwogIGNyZWF0ZVdpbmRvdygpOwpwaHlzaWNhbENvcmVz",
    "OiAoKSA9PiBwaHlzaWNhbENvcmVzLCBtb2RTY3JpcHRzOiAoKSA9PiBtb2RTY3JpcHRzIH0pOy8qIGdlb21vZGtpdC1zdGFn",
    "ZS1wcmVsb2FkICovY29udGV4dEJyaWRnZS5leHBvc2VJbk1haW5Xb3JsZCgnZGVza3RvcCcsIHsKICBzaW11bGF0aW9uOgpp",
    "cGNSZW5kZXJlci5vbignc2ltdWxhdGlvbjpwb3J0JywgKGV2ZW50LCBwYXlsb2FkKSA9PiB7CiAgd2luZG93LnBvc3RNZXNz",
    "YWdlKHsgdHlwZTogJ2dlby1zaW11bGF0aW9uLXBvcnQnLCBpZDogcGF5bG9hZC5pZCB9LCAnKicsLyogZ2VvbW9ka2l0LXN0",
    "YWdlLXJlbmRlcmVyICovd2luZG93Ll9fZ2VvPXtnbG9iZTp4ZSx3b3JsZDpOcix1aTpfZSxhdWRpbzpubixyZWNvcmRlcjpY",
    "M2EsZG06SnIsZ2V0U2ltOigpPT5IZQp2YXIgblo9Y2xhc3MgZXh0ZW5kcyBhWntjb25zdHJ1Y3Rvcih0PXt9KXtsZXQgYT10",
    "LmNsaWVudHx8bmV3IFhZKHQpO3N1cGVyKGEpLHRoaXMuYm9vdENsZWFudXBzPVtdfQphc3luYyBzdWJzY3JpYmUodCxhPXt9",
    "KXtyZXR1cm4gdGhpcy5jbGllbnQuc3Vic2NyaWJlVmlldyh0LGEsITApfWFzeW5jIHVuc3Vic2NyaWJlKHQpe3JldHVybiB0",
    "aGlzLmNsaWVudC5zdWJzY3JpYmVWaWV3KHQse30sITEpfWFzeW5jIHF1ZXJ5Vmlldyh0LGE9e30pe3JldHVybiB0aGlzLmNs",
    "aWVudC52aWV3U25hcHNob3QodCxhKX1hc3luYyBjb21tYW5kKHQsYT1bXSl7cmV0dXJuKGF3YWl0IHRoaXMuY2xpZW50LmRv",
    "bWFpbkNhbGwodCxhKSkucmVzdWx0fQpuYXZpZ2F0ZShlLHQpe3JldHVybiBlPy5raW5kPT09Im1vZHVsZSImJlZGZSh0aGlz",
    "KSx0aGlzLl9uYXZpZ2F0aW9uLm5hdmlnYXRlKGUsdCl9LGdvQmFjaygpe3JldHVybiB0aGlzLl9uYXZpZ2F0aW9uLmJhY2so",
    "KX0KZnVuY3Rpb24gc2d0KGUpe2lmKCFIZSlyZXR1cm4hMTtsZXQgdD1DemUoZSxIZS5zcGVlZElkeCxXby5wcmV2aW91c1Nw",
    "ZWVkKTs=",
  ].join(""),
  "base64",
);

export const newMacExecutable = Buffer.from("signed executable");
export const newMacSeal = Buffer.from("new seal");
export const newMacPlist = Buffer.from(
  "<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict><key>algorithm</key><string>SHA256</string><key>hash</key><string>3ba3f8c7d697b72760116d9a6032756f6755d6e28e6d26b0df21335adda77cfd</string>",
);
export const newWorker = (original: Buffer) =>
  Buffer.concat([Buffer.from("/* geomodkit-worker-stage-placeholder */"), original]);
