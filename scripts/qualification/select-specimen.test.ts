import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { macosArm64 } from "../test-support/platform-gates.ts";
import { inventory } from "./inventory.ts";
import { formatRefusal, vendorLayout } from "./paths.ts";
import { decodeBaseline, selectSpecimen } from "./selection.ts";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const bundle = "Geoplanetical.app";
const manifest = "appmanifest_940230.acf";
const master = "master-27160664";
const run = "run-001";

async function populate(game: string, manifestPath: string) {
  const tree = join(game, bundle);
  await mkdir(join(tree, "Versions/A/empty"), { recursive: true, mode: 0o755 });
  await writeFile(join(tree, "Versions/A/file"), "", { mode: 0o644 });
  await writeFile(join(tree, "Versions/A/payload"), "A", { mode: 0o644 });
  await symlink("A", join(tree, "Versions/Current"));
  await writeFile(manifestPath, "A", { mode: 0o644 });
  return tree;
}

macosArm64("qualifies isolated specimens and sanitizes refusals", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-qualification-"));
  const fixtures = join(root, "fixtures");
  const steam = join(root, "steamapps");
  const vendorGame = join(steam, "common/Geoplanetical");
  const pristineRoot = join(fixtures, master);
  const trialRoot = join(fixtures, run);
  const trialGame = join(trialRoot, "game");
  const trialManifest = join(trialRoot, "manifest", manifest);
  const sentinel = "private-sentinel";
  const frozen: string[] = [];
  try {
    await populate(vendorGame, join(steam, manifest));
    const layout = await vendorLayout(steam);
    const prefix = `game/${bundle}`;
    const directory = (path: string) => ({ path, mode: 0o555, kind: "directory" });
    const file = (path: string, bytes: string) => ({
      path,
      mode: 0o444,
      kind: "file",
      sizeBytes: bytes.length,
      sha256: digest(bytes),
    });
    const entries = [
      directory(prefix),
      directory(`${prefix}/Versions`),
      directory(`${prefix}/Versions/A`),
      directory(`${prefix}/Versions/A/empty`),
      file(`${prefix}/Versions/A/file`, ""),
      file(`${prefix}/Versions/A/payload`, "A"),
      { path: `${prefix}/Versions/Current`, mode: 0o555, kind: "link", target: "A" },
      file(`manifest/${manifest}`, "A"),
    ];
    const inventorySha256 = digest(JSON.stringify(entries));
    expect((await inventory(layout, "vendor")).inventorySha256).toBe(inventorySha256);
    await writeFile(join(vendorGame, sentinel), "unrelated");
    expect((await inventory(await vendorLayout(steam), "vendor")).inventorySha256).toBe(
      inventorySha256,
    );
    await mkdir(join(vendorGame, ".geomodforge-transaction-stale"));
    await expect(vendorLayout(steam)).rejects.toThrow("unexpected-layout");

    for (const copy of [pristineRoot, trialRoot]) {
      await mkdir(join(copy, "manifest"), { recursive: true });
      const tree = await populate(join(copy, "game"), join(copy, "manifest", manifest));
      if (copy === pristineRoot) {
        const dirs = [
          copy,
          join(copy, "game"),
          join(copy, "manifest"),
          tree,
          join(tree, "Versions"),
          join(tree, "Versions/A"),
          join(tree, "Versions/A/empty"),
        ];
        for (const dir of dirs) {
          await chmod(dir, 0o555);
          frozen.push(dir);
        }
        await chmod(join(tree, "Versions/A/file"), 0o444);
        await chmod(join(tree, "Versions/A/payload"), 0o444);
        await chmod(join(copy, "manifest", manifest), 0o444);
      }
    }
    const profile = join(trialRoot, "profile");
    await mkdir(profile);
    const pin = { sizeBytes: 1, sha256: digest("A") };
    const bytes = Buffer.from(
      JSON.stringify({
        build: {
          keyVersion: 1,
          gameVersion: "1.2.2",
          store: { kind: "steam", appId: "940230", buildId: "27160664" },
          target: { platform: "darwin", arch: "arm64" },
          pristine: { asar: pin, executable: pin, worker: pin, plist: pin, seal: pin },
        },
        asarHeaderSha256: digest("header"),
        entries,
        inventorySha256,
      }),
    );
    expect(() => decodeBaseline(bytes, digest("wrong"))).toThrow("baseline-pin-mismatch");
    const approved = decodeBaseline(bytes, digest(bytes));
    const select = () => selectSpecimen(fixtures, run, [steam], approved);
    const verified = await select();
    expect(await select()).toEqual(verified);
    expect(verified).toEqual({
      ...approved,
      pristine: { gameRoot: `${master}/game`, manifestPath: `${master}/manifest/${manifest}` },
      trial: {
        gameRoot: `${run}/game`,
        manifestPath: `${run}/manifest/${manifest}`,
        profileDir: `${run}/profile`,
        savesDir: `${run}/profile/saves`,
      },
    });

    const member = join(trialGame, bundle, sentinel);
    async function refusal(code: string) {
      const result = await select().catch(formatRefusal);
      expect(result).toBe(`${code} trial`);
      expect(result).not.toContain(sentinel);
      expect(result).not.toContain(root);
    }
    await writeFile(member, "new");
    await refusal("inventory-mismatch");
    await rm(member);
    await symlink(`../${sentinel}`, member);
    await refusal("invalid-link");
    await rm(member);
    await link(trialManifest, member);
    await refusal("shared-identity");
    await rm(member);
    await writeFile(trialManifest, "B");
    await refusal("inventory-mismatch");
    await writeFile(trialManifest, "A");
    const payload = join(trialGame, bundle, "Versions/A/payload");
    await writeFile(payload, "B");
    await refusal("inventory-mismatch");
    await writeFile(payload, "A");
    const empty = join(trialGame, bundle, "Versions/A/empty");
    await rm(empty, { recursive: true });
    await refusal("inventory-mismatch");
    await mkdir(empty);
    await writeFile(join(profile, sentinel), "save");
    await refusal("unexpected-layout");
    await rm(join(profile, sentinel));
    await mkdir(join(trialGame, ".geomodforge-transaction-stale"));
    await refusal("unexpected-layout");
    await rm(join(trialGame, ".geomodforge-transaction-stale"), { recursive: true });
    const alias = join(root, "protected-alias");
    await symlink(fixtures, alias);
    await expect(selectSpecimen(fixtures, run, [alias], approved)).rejects.toThrow(
      "protected-overlap",
    );
    await expect(selectSpecimen(fixtures, run, [fixtures.toUpperCase()], approved)).rejects.toThrow(
      "protected-overlap",
    );
    await expect(selectSpecimen(fixtures, sentinel, [steam], approved)).rejects.toThrow(
      "invalid-run-id",
    );
    expect(await select()).toEqual(verified);
  } finally {
    for (const dir of frozen) await chmod(dir, 0o755);
    await rm(root, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "darwin" && process.arch === "arm64")(
  "refuses unsupported hosts before reading any path",
  () => {
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "select-specimen.ts"), "select"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("unsupported-host command\n");
  },
);

macosArm64("records exact link targets and refuses invalid UTF-8", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-qualification-"));
  const steam = join(root, "steamapps");
  try {
    const tree = await populate(join(steam, "common/Geoplanetical"), join(steam, manifest));
    const replacement = "�";
    await writeFile(join(tree, "Versions", replacement), "A", { mode: 0o644 });
    const member = join(tree, "Versions/Other");
    await symlink(replacement, member);
    const control = await inventory(await vendorLayout(steam), "vendor");
    expect(control.entries).toContainEqual(
      expect.objectContaining({ path: `game/${bundle}/Versions/Other`, target: replacement }),
    );
    await rm(member);
    await symlink(Buffer.from([0xff]), member);
    await expect(inventory(await vendorLayout(steam), "vendor")).rejects.toThrow("invalid-link");
    await rm(member);
    await symlink(Buffer.from([0x41, 0x2f, 0x2e, 0x2e, 0x2f, 0xff]), member);
    await expect(inventory(await vendorLayout(steam), "vendor")).rejects.toThrow("invalid-link");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

macosArm64("validates the baseline path before opening it", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-qualification-"));
  const select = (file: string) =>
    spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "select-specimen.ts"),
        "select",
        "--steamapps-root",
        join(root, "steamapps"),
        "--fixtures-root",
        join(root, "fixtures"),
        "--run-id",
        run,
        "--baseline-file",
        file,
        "--baseline-sha256",
        digest("pin"),
      ],
      { encoding: "utf8" },
    ).stderr;
  try {
    const plain = join(root, "plain");
    const backup = join(root, "Mods_backup");
    for (const dir of [plain, backup]) {
      await mkdir(dir);
      await writeFile(join(dir, "baseline.json"), "{}");
    }
    await symlink(plain, join(root, "alias"));
    expect(select(join(plain, "baseline.json"))).toBe("baseline-pin-mismatch baseline\n");
    expect(select(join(backup, "baseline.json"))).toBe("backup-path baseline\n");
    expect(select(`${plain}/missing_backup/../baseline.json`)).toBe("backup-path baseline\n");
    expect(select(join(root, "alias", "baseline.json"))).toBe("redirected-input baseline\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

macosArm64("trial inventory detects a mode-only change ignored by baseline selection", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-qualification-"));
  try {
    const manifestPath = join(root, manifest);
    const tree = await populate(root, manifestPath);
    const layout = { bundle: tree, manifestPath };
    const normalized = await inventory(layout, "trial");
    const exact = await inventory(layout, "trial", new Set(), "exact");
    await chmod(join(tree, "Versions/A/payload"), 0o666);
    expect((await inventory(layout, "trial")).entries).toEqual(normalized.entries);
    expect((await inventory(layout, "trial", new Set(), "exact")).entries).not.toEqual(
      exact.entries,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

macosArm64(
  "inventory ignores LastPlayed while retaining the Steam build and depot fields",
  async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-qualification-"));
    try {
      const manifestPath = join(root, manifest);
      const bundle = await populate(root, manifestPath);
      const layout = { bundle, manifestPath };
      const pinned = ["appid", "buildid", "installdir", "StateFlags", "TargetBuildID", "manifest"];
      const source = [
        '"AppState"',
        "{",
        ...pinned.map((field) => `  "${field}" "111"`),
        '  "LastPlayed" "123"',
        "}",
        "",
      ].join("\r\n");
      await writeFile(manifestPath, source);
      const baseline = (await inventory(layout, "vendor")).inventorySha256;
      await writeFile(manifestPath, source.replace('"123"', '"4567890123"'));
      expect((await inventory(layout, "vendor")).inventorySha256).toBe(baseline);
      for (const field of pinned) {
        await writeFile(manifestPath, source.replace(`"${field}" "111"`, `"${field}" "222"`));
        expect((await inventory(layout, "vendor")).inventorySha256).not.toBe(baseline);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

macosArm64(
  "qualification preflight returns unsupported identity with the failed comparison",
  async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-qualification-"));
    try {
      const steam = join(root, "steamapps");
      const game = join(steam, "common/Geoplanetical");
      await mkdir(join(game, bundle), { recursive: true });
      const manifestPath = join(steam, manifest);
      await writeFile(
        manifestPath,
        '"AppState" { "appid" "940230" "buildid" "0" "installdir" "Geoplanetical" }',
      );
      const args = [
        join(import.meta.dirname, "../check-preflight.ts"),
        "--mac-baseline",
        "--game-root",
        game,
        "--manifest-path",
        manifestPath,
      ];
      for (const [input, reason, comparison] of [
        [
          '"AppState" { "appid" "940230" "buildid" "0" "installdir" "Geoplanetical" }',
          "unsupported-identity",
          { subject: "buildid", expected: "27160664", observed: "0" },
        ],
        [Buffer.from([0xff]), "malformed-input", { observed: "ERR_ENCODING_INVALID_ENCODED_DATA" }],
        [null, "missing-input", { observed: "ENOENT" }],
      ] as const) {
        if (input === null) await rm(manifestPath);
        else await writeFile(manifestPath, input);
        const result = spawnSync(process.execPath, args, { encoding: "utf8" });
        expect(result.status, result.stderr).toBe(1);
        const [token, details = ""] = result.stderr.trim().split("\n");
        expect(token).toBe(reason);
        expect(JSON.parse(details)).toMatchObject([
          {
            evidence: expect.arrayContaining([
              { kind: "file", path: manifestPath },
              expect.objectContaining(comparison),
            ]),
          },
        ]);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
