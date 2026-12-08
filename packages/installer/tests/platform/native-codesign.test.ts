import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { macHeader, macRolePaths } from "@geomodforge/contracts";
import { expect } from "vitest";
import { macosArm64 } from "../../../../scripts/test-support/platform-gates.ts";
import { digest, observeFile } from "../../src/platform/files/snapshot.js";
import { CodeSignatureError, checkCodeSignature } from "../../src/platform/macos/code-signature.ts";
import { signStage } from "../../src/platform/macos/sign-stage.js";

macosArm64("signs and verifies an arm64 app and rejects a tampered sealed resource", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-format-native-"));
  try {
    const bundle = join(root, "FormatSmoke.app");
    const executable = join(bundle, "Contents/MacOS/format-smoke");
    const resource = join(bundle, "Contents/Resources/sealed.txt");
    const source = join(root, "main.c");
    await mkdir(dirname(executable), { recursive: true });
    await mkdir(dirname(resource), { recursive: true });
    await writeFile(source, "int main(void) { return 0; }");
    await promisify(execFile)("xcrun", ["clang", "-arch", "arm64", source, "-o", executable]);
    await writeFile(resource, "sealed");
    await writeFile(
      join(bundle, "Contents/Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>format-smoke</string>
<key>CFBundleIdentifier</key><string>org.example.format-smoke</string>
<key>CFBundleName</key><string>FormatSmoke</string>
<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
</dict></plist>`,
    );
    await chmod(executable, 0o751);
    await chmod(resource, 0o640);
    await checkCodeSignature(bundle, "sign");
    await checkCodeSignature(bundle);
    expect((await stat(executable)).mode & 0o7777).toBe(0o751);
    expect((await stat(resource)).mode & 0o7777).toBe(0o640);
    await writeFile(resource, "tampered");
    const verification = checkCodeSignature(bundle);
    await expect(verification).rejects.toBeInstanceOf(CodeSignatureError);
    await expect(verification).rejects.toMatchObject({ invalidSeal: true });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

macosArm64("verifies signed staging outputs and preserves the original bundle", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-native-stage-"));
  try {
    const bundle = join(root, "Geoplanetical.app");
    const stage = join(root, "stage");
    const executable = join(bundle, macRolePaths.executable);
    const plist = join(bundle, macRolePaths.plist);
    const source = join(root, "main.c");
    await mkdir(dirname(executable), { recursive: true });
    await mkdir(dirname(join(bundle, macRolePaths.worker)), { recursive: true });
    await mkdir(stage);
    await writeFile(source, "int main(void) { return 0; }");
    await promisify(execFile)("xcrun", ["clang", "-arch", "arm64", source, "-o", executable]);
    await writeFile(join(bundle, macRolePaths.asar), "original archive", { mode: 0o640 });
    await writeFile(join(bundle, macRolePaths.worker), "original worker", { mode: 0o640 });
    await writeFile(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>${macRolePaths.executable.split("/").at(-1)}</string>
<key>CFBundleIdentifier</key><string>org.example.geomodforge-native-stage</string>
<key>CFBundleName</key><string>StageSmoke</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict>
<key>algorithm</key><string>SHA256</string><key>hash</key><string>${macHeader}</string>
</dict></dict>
</dict></plist>`,
    );
    await checkCodeSignature(bundle, "sign");
    const fingerprint = async (path: string) => {
      const { value, mode } = await observeFile(path, digest);
      return { ...value, mode };
    };
    const paths = Object.values(macRolePaths).map((path) => join(bundle, path));
    const before = await Promise.all(paths.map(fingerprint));
    const staged = async (name: string) => {
      const path = join(stage, name);
      await writeFile(path, `changed ${name}`, { mode: 0o640 });
      return { path, ...(await fingerprint(path)) };
    };
    const worker = await staged("worker");
    const asar = await staged("asar");
    const header = "a".repeat(64);
    const destinations = {
      executable: join(stage, "executable"),
      seal: join(stage, "seal"),
      plist: join(stage, "plist"),
    };
    const outputs = await signStage(
      bundle,
      stage,
      { worker, asar, header },
      destinations,
      fingerprint,
    );
    expect(outputs.size).toBe(5);
    expect(await readFile(destinations.plist, "utf8")).toContain(header);
    for (const { path, ...expected } of outputs.values())
      expect(await fingerprint(path)).toEqual(expected);
    expect(await Promise.all(paths.map(fingerprint))).toEqual(before);
    await checkCodeSignature(bundle);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
