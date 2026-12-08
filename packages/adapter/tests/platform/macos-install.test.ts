import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { expect, test, vi } from "vitest";
import { macosArm64 } from "../../../../scripts/test-support/platform-gates.ts";
import { appManagementRefusal } from "../../src/platform/macos/app-management.ts";
import * as signatureTools from "../../src/platform/macos/code-signature.ts";
import { checkCodeSignature } from "../../src/platform/macos/code-signature.ts";
import { discoverSteamTarget } from "../../src/platform/macos/discover-target.ts";
import { inspectGameState } from "../../src/platform/macos/game-state.ts";
import { macRelease } from "../../src/platform/macos/release-profile.ts";
import { stageSignedBundle } from "../../src/platform/macos/stage-signed-bundle.ts";
import { installRoles } from "../../src/release/install-roles.ts";
import { refusal } from "../../src/shared/install-errors.ts";
import { publishInstallTransaction } from "../../src/transaction/publish-install-transaction.ts";
import { createMacInstallImage } from "../release/fixtures/durable-format-image.ts";
import { injectSyncCloseFaults } from "../transaction/directory-sync-faults.ts";

macosArm64("deduplicates the primary Steam library and rejects a redirected bundle", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-discovery-"));
  try {
    const apps = join(root, "steamapps");
    const gameRoot = join(apps, "common", "Geoplanetical");
    const bundle = join(gameRoot, "Geoplanetical.app");
    const manifestPath = join(apps, "appmanifest_940230.acf");
    await mkdir(bundle, { recursive: true });
    await writeFile(manifestPath, '"AppState" { "appid" "940230" "installdir" "Geoplanetical" }');
    await writeFile(
      join(apps, "libraryfolders.vdf"),
      `"libraryfolders" { "0" { "path" "${root}" } }`,
    );
    await expect(discoverSteamTarget(root)).resolves.toEqual({ gameRoot, manifestPath });
    await rm(bundle, { recursive: true });
    await symlink(root, bundle);
    await expect(discoverSteamTarget(root)).rejects.toThrow("Redirected");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

macosArm64.each([
  ['Atlas 2.5" SSD', String.raw`Atlas 2.5\" SSD`],
  ["Atlas \\ SSD", String.raw`Atlas \\ SSD`],
])("discovers a library with a literal %s directory name", async (name, encoded) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-discovery-"));
  try {
    const apps = join(root, "steamapps");
    const libraryApps = join(root, name, "steamapps");
    const gameRoot = join(libraryApps, "common", "Geoplanetical");
    const manifestPath = join(libraryApps, "appmanifest_940230.acf");
    await mkdir(join(gameRoot, "Geoplanetical.app"), { recursive: true });
    await mkdir(apps);
    await writeFile(manifestPath, '"AppState" { "appid" "940230" "installdir" "Geoplanetical" }');
    await writeFile(
      join(apps, "libraryfolders.vdf"),
      `"libraryfolders" { "1" { "path" "${root}/${encoded}" } }`,
    );
    await expect(discoverSteamTarget(root)).resolves.toEqual({ gameRoot, manifestPath });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("samples exact-name process state and rejects malformed output", async () => {
  const run = vi.fn();
  run.mockResolvedValueOnce({ stdout: "42\n", stderr: "" });
  run.mockRejectedValueOnce({ code: 1, stdout: "", stderr: "" });
  run.mockResolvedValueOnce({ stdout: "not-a-pid", stderr: "" });
  await expect(inspectGameState("Geoplanetical", run)).resolves.toMatchObject({
    reason: "game-running",
  });
  await expect(inspectGameState("Geoplanetical", run)).resolves.toBeUndefined();
  await expect(inspectGameState("Geoplanetical", run)).resolves.toMatchObject({
    reason: "game-state-unknown",
  });
  expect(run).toHaveBeenCalledWith("/usr/bin/pgrep", ["-x", "Geoplanetical"], expect.any(Object));
});

test("separates seal failures from tool errors and accepts informational stderr", async () => {
  const run = vi.fn();
  run.mockRejectedValueOnce({ code: 1, stderr: "a sealed resource is missing or invalid" });
  run.mockRejectedValueOnce({ code: "ENOENT" });
  run.mockResolvedValueOnce({ stdout: "", stderr: "replacing existing signature" });
  const bundle = "Geoplanetical.app";
  await expect(checkCodeSignature(bundle, "verify", run)).rejects.toMatchObject({
    invalidSeal: true,
  });
  await expect(checkCodeSignature(bundle, "verify", run)).rejects.toMatchObject({
    invalidSeal: false,
  });
  await expect(checkCodeSignature(bundle, "sign", run)).resolves.toBeUndefined();
});

test("recovers in reverse macOS publication order", () => {
  expect(installRoles(macRelease, true)).toEqual(["worker", "asar", "plist", "seal", "executable"]);
  expect(installRoles(macRelease)).toEqual(["executable", "seal", "plist", "asar", "worker"]);
});

macosArm64.each(["copy", "plist", "sign", "verify", "delta", "success"] as const)(
  "removes the private signing tree after %s",
  async (outcome) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-signing-"));
    const stage = join(root, "stage");
    const profile = macRelease;
    const digest = "f".repeat(64);
    const sign = vi
      .spyOn(signatureTools, "checkCodeSignature")
      .mockImplementation(async (bundle, operation) => {
        if (outcome === "sign" && operation === "sign") throw new Error("sign failed");
        if (outcome === "verify" && !operation) throw new Error("verify failed");
        if (outcome === "delta" && operation === "sign") {
          await writeFile(join(bundle, "unexpected"), "unexpected");
        }
      });
    try {
      await mkdir(stage);
      const worker = join(stage, "worker");
      const asar = join(stage, "archive");
      await writeFile(worker, "staged worker");
      await writeFile(asar, "staged ASAR");
      if (outcome !== "copy") {
        for (const member of [
          profile.executable,
          profile.asar,
          profile.looseWorker,
          profile.bundle.plist,
          profile.bundle.seal,
        ]) {
          const path = join(root, member.path);
          await mkdir(dirname(path), { recursive: true });
          const plist = `<key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict><key>algorithm</key><string>SHA256</string><key>hash</key><string>${profile.asar.headerJsonSha256}</string>`;
          await writeFile(
            path,
            member === profile.bundle.plist && outcome !== "plist" ? plist : "original",
          );
        }
      }
      const prepare = stageSignedBundle(
        { gameRoot: root, profile },
        { path: stage, openStageFile: (name) => open(join(stage, name), "wx") },
        profile.bundle,
        worker,
        asar,
        digest,
      );
      if (outcome === "success") {
        await expect(prepare).resolves.toHaveLength(3);
      } else {
        const diagnostics = {
          copy: "ditto",
          plist: "Unexpected plist",
          sign: "sign failed",
          verify: "verify failed",
          delta: "unexpected bundle member",
        };
        await expect(prepare).rejects.toThrow(diagnostics[outcome]);
      }
      expect((await readdir(stage)).filter((entry) => entry.startsWith("signing-"))).toEqual([]);
    } finally {
      sign.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  },
);

async function macFixture(root: string, steamApps?: string) {
  const { bundle, files, gameRoot, manifestPath, profile } = await createMacInstallImage(
    root,
    steamApps,
  );
  return {
    bundle,
    files,
    gameRoot,
    manifestPath,
    install: (
      gameState: NonNullable<
        NonNullable<Parameters<typeof publishInstallTransaction>[1]>["gameState"]
      > = async () => undefined,
    ) =>
      publishInstallTransaction(
        { gameRoot, manifestPath },
        {
          profile,
          lockDirectory: join(root, "locks"),
          gameState,
        },
      ),
    profile,
  };
}

macosArm64.each(["executable", "looseWorker"] as const)(
  "identifies a probe left by SIGKILL in the %s parent on a bare rerun",
  async (role) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-mac-"));
    try {
      const preLock = role === "executable";
      const apps = join(root, "Library", "Application Support", "Steam", "steamapps");
      const temp = join(root, "temp");
      await mkdir(temp);
      if (preLock) {
        await mkdir(apps, { recursive: true });
        await writeFile(join(apps, "libraryfolders.vdf"), '"libraryfolders" {}');
      }
      const data = await macFixture(root, preLock ? apps : undefined);
      const parent = dirname(join(data.gameRoot, data.profile[role].path));
      const sentinel = join(parent, ".geomodforge-unrelated");
      await writeFile(sentinel, "unrelated");
      const transaction = new URL("../../src/transaction/install-transaction.ts", import.meta.url)
        .href;
      const child = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `
            import childProcess from "node:child_process";
            import fs from "node:fs/promises";
            import { promisify } from "node:util";
            import { syncBuiltinESMExports } from "node:module";
            import { dirname, basename } from "node:path";
            const [root, gameRoot, parent, profile, transaction, manifestPath] = process.argv.slice(1);
            const open = fs.open;
            fs.open = async (path, flags, ...args) => {
              const file = await open(path, flags, ...args);
              if (flags === "wx" && dirname(path) === parent && basename(path).startsWith(".geomodforge-")) {
                process.kill(process.pid, "SIGKILL");
              }
              return file;
            };
            const execFile = childProcess.execFile;
            childProcess.execFile = Object.assign(execFile.bind(childProcess), {
              [promisify.custom]: async () => ({ stdout: "", stderr: "" }),
            });
            syncBuiltinESMExports();
            const { withInstallTarget } = await import(transaction);
            const result = await withInstallTarget({ gameRoot, manifestPath }, () => "ready", {
              profile: JSON.parse(profile), lockDirectory: root + "/locks",
              freeBytes: async () => 2n ** 50n, gameState: async () => undefined,
            });
            console.error(result);
          `,
          root,
          data.gameRoot,
          parent,
          JSON.stringify(data.profile),
          transaction,
          data.manifestPath,
        ],
        {
          encoding: "utf8",
          timeout: 15000,
          env: {
            ...process.env,
            HOME: root,
            TMPDIR: preLock ? temp : root,
            GEOMODFORGE_SPECIMEN_ROOT: "",
          },
        },
      );
      expect(child.signal, child.stderr).toBe("SIGKILL");
      const locks = join(root, "locks");
      if (preLock) await expect(stat(locks)).rejects.toMatchObject({ code: "ENOENT" });
      else expect(await readdir(locks)).toHaveLength(1);
      const probes = (await readdir(parent)).filter(
        (name) => name.startsWith(".geomodforge-") && name !== ".geomodforge-unrelated",
      );
      expect(probes).toHaveLength(1);
      const [name] = probes;
      if (!name) throw new Error("Probe was not created.");
      const interrupted = join(parent, name);
      await expect(data.install()).resolves.toMatchObject({
        reason: "input-changed",
        path: interrupted,
        detail: expect.stringContaining("Possible interrupted installer writability probe"),
      });
      expect(await readFile(interrupted, "utf8")).toBe("");
      expect(await readFile(sentinel, "utf8")).toBe("unrelated");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test.each(["EPERM", "EACCES", "EROFS"])("classifies a live macOS write denial with %s", (code) => {
  const result = appManagementRefusal(
    "Geoplanetical.app/Contents/MacOS/probe",
    Object.assign(new Error(code), { code }),
  );
  if (code === "EPERM") {
    expect(result).toMatchObject({
      reason: "app-management-required",
      detail: expect.stringContaining("Privacy & Security"),
    });
    expect(result?.detail).toContain("Terminal or iTerm");
  } else {
    expect(result).toBeUndefined();
  }
});

macosArm64.each(["seal", "tool", "sign", "verify", "publish", "recovery"] as const)(
  "retains the right state after macOS %s failure",
  async (fault) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-mac-transaction-"));
    try {
      const { bundle, files, gameRoot, install, profile } = await macFixture(root);
      const transactions = async () =>
        (await readdir(gameRoot)).filter((name) => name.startsWith(".geomodforge-transaction-"));
      const retired = ".geomodforge-transaction-retired";
      if (fault === "seal") {
        await mkdir(join(gameRoot, retired));
        await writeFile(join(gameRoot, retired, "recovered-journal.json"), "{}");
      }
      let liveChecks = 0;
      const sign = vi
        .spyOn(signatureTools, "checkCodeSignature")
        .mockImplementation(async (path, operation) => {
          if (path === bundle) {
            liveChecks += 1;
            if (liveChecks === 1 && fault === "seal") {
              throw new signatureTools.CodeSignatureError("verify", path, {
                code: 1,
                stderr: "unsealed contents present in the bundle root",
              });
            }
            if (liveChecks === 1 && fault === "tool") {
              throw new signatureTools.CodeSignatureError("verify", path, { code: "ENOENT" });
            }
            if (
              liveChecks >= 3 &&
              (fault === "recovery" || (fault === "publish" && liveChecks === 3))
            ) {
              throw new signatureTools.CodeSignatureError("verify", path, { code: "ENOENT" });
            }
          } else if (operation === "sign") {
            if (fault === "sign") throw new Error("Injected sign failure");
            await writeFile(
              join(path, relative(profile.bundle.path, profile.bundle.seal.path)),
              "new seal",
            );
            await writeFile(
              join(path, relative(profile.bundle.path, profile.executable.path)),
              "signed executable",
            );
          } else if (fault === "verify") {
            throw new Error("Injected staged verify failure");
          }
        });
      try {
        const expected = {
          seal: "input-changed",
          tool: "unreadable-input",
          sign: "stage-failed",
          verify: "stage-failed",
          publish: "publish-failed",
          recovery: "publish-failed",
        };
        const result = await install();
        expect(result).toMatchObject({ status: "refused", reason: expected[fault] });
        if (fault === "publish" || fault === "recovery") {
          expect(result).toMatchObject({
            operation: "verify published bundle signature",
            detail: expect.stringContaining("ENOENT"),
          });
          expect("journalPath" in result).toBe(true);
          if (!("journalPath" in result) || !result.journalPath) throw new Error("Missing journal");
          const directory = dirname(result.journalPath);
          expect(await readdir(directory)).not.toContain("receipt.json");
          expect((await readdir(directory)).some((name) => name.startsWith("signing-"))).toBe(
            false,
          );
          if (fault === "recovery") {
            await expect(install()).resolves.toMatchObject({
              reason: "recovery-failed",
              operation: "verify restored bundle signature",
            });
            expect(await readdir(directory)).toContain("journal.json");
            sign.mockResolvedValue(undefined);
          }
          await expect(install()).resolves.toMatchObject({
            status: "recovered",
            hint: expect.stringContaining("App Management"),
          });
          expect(await readdir(directory)).toContain("recovered-journal.json");
        } else {
          expect(await transactions()).toEqual(fault === "seal" ? [retired] : []);
          if (fault === "seal" || fault === "tool") {
            await expect(readdir(join(root, "locks"))).rejects.toMatchObject({ code: "ENOENT" });
          }
        }
        for (const [rolePath, bytes] of files) {
          const path = join(gameRoot, rolePath);
          expect(await readFile(path)).toEqual(bytes);
          expect((await stat(path)).mode & 0o777).toBe(
            rolePath === profile.executable.path ? 0o751 : 0o640,
          );
        }
      } finally {
        sign.mockRestore();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

macosArm64.each([0, 1, 2, 3, 4, 5, "third-state"] as const)(
  "reconciles macOS publication prefix %s",
  async (prefix) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-mac-transaction-"));
    const sign = vi
      .spyOn(signatureTools, "checkCodeSignature")
      .mockImplementation(async (path, operation) => {
        if (operation === "sign") {
          await writeFile(join(path, "Contents/_CodeSignature/CodeResources"), "new seal");
          await writeFile(join(path, "Contents/MacOS/Geoplanetical"), "signed executable");
        }
      });
    try {
      const { files, gameRoot, install } = await macFixture(root);
      const originals = await Promise.all(
        files.map(async ([path]) => (await stat(join(gameRoot, path))).ino),
      );
      const inspect = async (executable: string) => {
        for (const name of await readdir(gameRoot)) {
          if (!name.startsWith(".geomodforge-transaction-")) continue;
          if (!(await readdir(join(gameRoot, name))).includes("journal.json")) continue;
          const inodes = await Promise.all(
            files.map(async ([path]) => (await stat(join(gameRoot, path))).ino),
          );
          const changed = inodes.filter((inode, index) => inode !== originals[index]);
          if (changed.length === (prefix === "third-state" ? 2 : prefix)) {
            return refusal("game-running", executable, "Injected running game sample.");
          }
        }
      };
      await expect(install(inspect)).resolves.toMatchObject({ reason: "game-running" });
      if (prefix === "third-state") {
        const [path] = files[0];
        await writeFile(join(gameRoot, path), "unexpected third state");
        await expect(install()).resolves.toMatchObject({ reason: "input-changed" });
        expect(await readFile(join(gameRoot, path), "utf8")).toBe("unexpected third state");
        return;
      }
      await expect(install()).resolves.toMatchObject({ status: "recovered" });
      for (const [path, bytes] of files)
        expect(await readFile(join(gameRoot, path))).toEqual(bytes);
      if (prefix === 5) {
        await expect(install()).resolves.toMatchObject({ status: "installed" });
        const installed = await Promise.all(
          files.map(async ([path]) => (await stat(join(gameRoot, path))).ino),
        );
        await expect(install()).resolves.toMatchObject({ status: "already-installed" });
        expect(
          await Promise.all(files.map(async ([path]) => (await stat(join(gameRoot, path))).ino)),
        ).toEqual(installed);
      }
    } finally {
      sign.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  },
);

const { rmOverride } = vi.hoisted(() => ({ rmOverride: vi.fn() }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rm: (...args: Parameters<typeof fs.rm>) => rmOverride(...args) ?? fs.rm(...args),
  };
});

macosArm64.each(["succeeds", "fails"])(
  "keeps signing output close first when use also fails and scratch removal %s",
  async (outcome) => {
    const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-signing-"));
    const stage = join(root, "stage");
    const trace: string[] = [];
    const syncFault = new Error("sync fault");
    const closeFault = new Error("close fault");
    const rmFault = new Error("rm fault");
    const sign = vi.spyOn(signatureTools, "checkCodeSignature").mockResolvedValue(undefined);
    try {
      const { gameRoot, profile, files } = await createMacInstallImage(root);
      await mkdir(stage);
      const worker = join(stage, "worker");
      const asar = join(stage, "archive");
      await writeFile(worker, "staged worker");
      await writeFile(asar, "staged archive");
      rmOverride.mockImplementation((path, options) => {
        if (dirname(path) !== stage || !relative(stage, path).startsWith("signing-")) return;
        trace.push("rm");
        expect(options).toEqual({ recursive: true, force: true });
        return outcome === "fails" ? Promise.reject(rmFault) : fs.rm(path, options);
      });
      const openStageFile = vi.fn(async (name: string) => {
        expect(name).toBe("integrity-carrier");
        const file = await fs.open(join(stage, name), "wx");
        injectSyncCloseFaults(file, trace, { sync: syncFault, close: closeFault });
        return file;
      });
      const error: unknown = await stageSignedBundle(
        { gameRoot, profile },
        { path: stage, openStageFile },
        profile.bundle,
        worker,
        asar,
        "f".repeat(64),
      ).catch((cause: unknown) => cause);
      expect(trace).toEqual(["sync", "close", "rm"]);
      expect(openStageFile).toHaveBeenCalledExactlyOnceWith("integrity-carrier");
      const trees = (await readdir(stage)).filter((entry) => entry.startsWith("signing-"));
      if (outcome === "succeeds") {
        expect(error).toBe(closeFault);
        expect(trees).toEqual([]);
      } else {
        expect(error).toBeInstanceOf(Error);
        if (!(error instanceof Error)) throw error;
        expect(error.message).toBe(
          `${String(closeFault)}; signing copy cleanup: ${String(rmFault)}`,
        );
        expect(error.cause).toBe(closeFault);
        expect(trees).toHaveLength(1);
      }
      for (const [path, bytes] of files)
        expect(await readFile(join(gameRoot, path))).toEqual(bytes);
    } finally {
      rmOverride.mockReset();
      sign.mockRestore();
      await fs.rm(root, { recursive: true, force: true });
    }
  },
);
