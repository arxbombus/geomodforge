import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { classifyWithProfile } from "../../adapter/src/release/read-only-preflight.ts";
import { realpath, withInstallerLock } from "../../adapter/src/transaction/installer-lock.ts";
import { fixture } from "../../adapter/tests/release/fixtures/preflight-image.ts";
import { runInstaller } from "../src/run-installer.ts";

const { transaction, classify, publish } = vi.hoisted(() => ({
  transaction: vi.fn(),
  classify: vi.fn(),
  publish: vi.fn(),
}));
vi.mock("../../adapter/src/transaction/install-transaction.ts", () => ({
  withInstallTarget: transaction,
}));
vi.mock("../../adapter/src/transaction/publish-install-transaction.ts", () => ({
  publishInstallTransaction: publish,
}));
vi.mock("../../adapter/src/release/read-only-preflight.ts", async (original) => ({
  ...(await original<typeof import("../../adapter/src/release/read-only-preflight.ts")>()),
  classifyPreflight: classify,
}));

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), "geomodforge-installer-cli-"));
  roots.push(root);
  return root;
}

test("source entry point reports help, refusal and usage on the pinned runtime", async () => {
  const root = await sandbox();
  const env = {
    ...process.env,
    HOME: root,
    TEMP: root,
    TMP: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    USERPROFILE: root,
  };
  expect(process.version).toBe("v24.23.0");
  const flags = ["--game-root", join(root, "game"), "--manifest-path", join(root, "manifest.acf")];
  const mac = process.platform === "darwin" && process.arch === "arm64";
  for (const [args, code, output] of [
    [["--help"], 0, "install"],
    [["status", ...flags], 1, "missing-input"],
    [
      ["install", ...flags],
      1,
      process.platform === "win32" || mac ? "missing-input" : "unsupported-platform",
    ],
    [["install", ...flags, "--check-only=false"], 2, "check-only"],
    [["install", ...flags, "--check-only=garbage"], 2, "check-only"],
    [["status", "--game-root", "game"], 2, "usage"],
    [["status", "--game-root", ""], 2, "usage"],
    [["install", "--game-root"], 2, "usage"],
    [["install", "--manifest-path="], 2, "usage"],
    [["install", "--game-root=", "--manifest-path="], 2, "usage"],
    [["install", "--game-root", "game", "--manifest-path", ""], 2, "usage"],
  ] as const) {
    const child = spawnSync(process.execPath, ["scripts/installer.ts", ...args], {
      env,
      encoding: "utf8",
    });
    expect(child.stdout + child.stderr).toContain(output);
    expect(child.status).toBe(code);
  }
  expect(await readdir(root)).toEqual([]);
});

async function inventory(path: string): Promise<unknown> {
  const entries = await readdir(path, { withFileTypes: true });
  return Promise.all(
    entries.map(async (entry) => {
      const child = join(path, entry.name);
      return [entry.name, entry.isDirectory() ? await inventory(child) : await readFile(child)];
    }),
  );
}

test.each([false, true])(
  "status preserves the image and active lock with edited archive %s",
  async (editedAsar) => {
    vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
    const root = await sandbox();
    const { paths, profile } = await fixture(
      { gameRoot: join(root, "game"), manifestPath: join(root, "manifest.acf") },
      { editedAsar },
    );
    const locks = join(root, "locks");

    await writeFile(join(root, "profile.json"), JSON.stringify(profile));
    classify.mockImplementation((inputs) => classifyWithProfile(inputs, profile));
    const expected = await classifyWithProfile(paths, profile);
    const result = await withInstallerLock(
      await realpath(paths.gameRoot),
      async () => {
        expect(await readdir(locks)).toHaveLength(1);
        const before = await inventory(root);
        const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
        expect(
          await runInstaller([
            "status",
            "--game-root",
            paths.gameRoot,
            "--manifest-path",
            paths.manifestPath,
          ]),
        ).toBe(editedAsar ? 1 : 0);
        expect(JSON.parse(stdout.mock.calls[0]?.[0])).toEqual(expected);
        expect(transaction).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
        expect(await inventory(root)).toEqual(before);
        return "checked";
      },
      locks,
    );
    expect(result).toBe("checked");
    expect(await readdir(locks)).toEqual([]);
  },
);

test.each([true, false])("dispatches install with check-only %s", async (checkOnly) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const inputs = { gameRoot: "game", manifestPath: "manifest.acf" };
  transaction.mockResolvedValue({ status: "ready" });
  publish.mockResolvedValue({ status: "installed" });
  expect(
    await runInstaller([
      "install",
      "--game-root",
      inputs.gameRoot,
      "--manifest-path",
      inputs.manifestPath,
      ...(checkOnly ? ["--check-only"] : []),
    ]),
  ).toBe(0);
  expect(classify).not.toHaveBeenCalled();
  if (checkOnly) {
    expect(transaction).toHaveBeenCalledExactlyOnceWith(inputs, expect.any(Function));
    expect(publish).not.toHaveBeenCalled();
  } else {
    expect(publish).toHaveBeenCalledExactlyOnceWith(inputs);
    expect(transaction).not.toHaveBeenCalled();
  }
});

test.each([[["status"]], [["--", "--check-only"]]])(
  "rejects unexpected install positionals beginning with %s before dispatch",
  async (positionals) => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(
      await runInstaller([
        "install",
        "--game-root",
        "game",
        "--manifest-path",
        "manifest.acf",
        ...positionals,
      ]),
    ).toBe(2);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("[usage]"));
    expect(publish).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(classify).not.toHaveBeenCalled();
  },
);

test.each([
  [{ status: "recovered", archivePath: "recovered-journal.json", hint: "Rerun install." }, 0],
  [{ status: "already-installed", journalPath: "journal.json", receiptPath: "receipt.json" }, 0],
  [{ status: "refused", reason: "recovery-failed" }, 1],
] as const)("reports recovery result %j with exit %i", async (result, code) => {
  const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
  publish.mockResolvedValue(result);
  expect(
    await runInstaller(["install", "--game-root", "game", "--manifest-path", "manifest.acf"]),
  ).toBe(code);
  expect(JSON.parse(stdout.mock.calls[0]?.[0])).toEqual(result);
  expect(transaction).not.toHaveBeenCalled();
  expect(classify).not.toHaveBeenCalled();
});
