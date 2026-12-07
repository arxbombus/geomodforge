import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { CodeSignatureError, checkCodeSignature } from "../../src/platform/macos/code-signature.ts";

test.runIf(process.platform === "darwin" && process.arch === "arm64")(
  "signs and verifies an arm64 app and rejects a tampered sealed resource",
  async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodkit-format-native-"));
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
  },
);
