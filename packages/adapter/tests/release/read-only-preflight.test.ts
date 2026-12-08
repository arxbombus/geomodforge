import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { CodeSignatureError } from "../../src/platform/macos/code-signature.ts";
import { packedPaths } from "../../src/release/binding-catalog.ts";
import {
  classifyPreflight,
  classifyWithProfile,
  verifyMacBaseline,
} from "../../src/release/read-only-preflight.ts";

import { fixture } from "./fixtures/preflight-image.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function inputs() {
  const gameRoot = await mkdtemp(join(tmpdir(), "modkit-preflight-"));
  roots.push(gameRoot);
  return { gameRoot, manifestPath: join(gameRoot, "manifest.acf") };
}

test("classifies a complete synthetic image", async () => {
  const { paths, profile } = await fixture(await inputs());
  const result = await classifyWithProfile(paths, profile);
  expect(result.status).toBe("clean");
  if (result.status === "clean") expect(result.bindings).toHaveLength(23);
});

test("reports duplicate binding after matching synthetic fingerprints and integrity", async () => {
  const { paths, profile } = await fixture(await inputs(), { duplicate: true });
  expect(await classifyWithProfile(paths, profile)).toMatchObject({
    status: "refused",
    reason: "binding-cardinality",
    binding: "main-scheme",
    path: packedPaths[0],
    expected: 1,
    observed: 2,
  });
});

test("refuses an unrelated same-length packed entry edit", async () => {
  const { paths, profile } = await fixture(await inputs(), { editedAsar: true });
  expect(await classifyWithProfile(paths, profile)).toMatchObject({
    status: "refused",
    reason: "fingerprint-mismatch",
    path: join(paths.gameRoot, profile.asar.path),
    expected: profile.asar.sha256,
  });
});

async function corruptOffset(archivePath: string, offset = '"offset":"0"') {
  const bytes = await readFile(archivePath);
  const at = bytes.indexOf(offset);
  if (at < 0) throw new Error("missing synthetic offset");
  bytes.write("x", at + '"offset":"'.length);
  await writeFile(archivePath, bytes);
  return createHash("sha256").update(bytes).digest("hex");
}

test("reports the archive fingerprint before a malformed packed member", async () => {
  const { paths, profile } = await fixture(await inputs());
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const observed = await corruptOffset(archivePath);
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "fingerprint-mismatch",
    path: archivePath,
    detail: expect.stringContaining("whole-file SHA-256 mismatch"),
    expected: profile.asar.sha256,
    observed,
  });
});

test("refuses a malformed packed member when the archive fingerprint matches", async () => {
  const { paths, profile } = await fixture(await inputs());
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const sha256 = await corruptOffset(archivePath);
  expect(
    await classifyWithProfile(paths, { ...profile, asar: { ...profile.asar, sha256 } }),
  ).toEqual({
    status: "refused",
    reason: "malformed-input",
    path: archivePath,
    detail: expect.stringContaining(`invalid packed ASAR entry ${packedPaths[0]}`),
  });
});

test("reports a malformed package.json before any fingerprint", async () => {
  const { paths, profile } = await fixture(await inputs());
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const header = (await readFile(archivePath)).toString("latin1");
  const offset = /"package\.json":\{"size":\d+,"offset":"\d+"/.exec(header)?.[0];
  if (!offset) throw new Error("missing synthetic package.json entry");
  await corruptOffset(archivePath, offset.slice(offset.indexOf('"offset"')));
  const executable = { ...profile.executable, sha256: "0".repeat(64) };
  expect(await classifyWithProfile(paths, { ...profile, executable })).toEqual({
    status: "refused",
    reason: "malformed-input",
    path: archivePath,
    detail: expect.stringContaining("invalid packed ASAR entry package.json"),
  });
});

test.each([
  ['"files":', '"xiles":'],
  ['"package.json":', '"package/json":'],
])("reports a missing package.json when header edit %s -> %s hides it", async (from, to) => {
  const { paths, profile } = await fixture(await inputs());
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const bytes = await readFile(archivePath);
  const at = bytes.indexOf(from);
  if (at < 0) throw new Error("missing synthetic header key");
  bytes.write(to, at);
  await writeFile(archivePath, bytes);
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "malformed-input",
    path: archivePath,
    detail: expect.stringContaining("missing ASAR entry package.json"),
  });
});

test("reports the archive fingerprint when a root fault leaves package.json reachable", async () => {
  const { paths, profile } = await fixture(await inputs(), {
    transformHeader: (json) => json.replace('{"files":', '{"sixe":0,"files":'),
  });
  expect((await classifyWithProfile(paths, profile)).status).toBe("clean");
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const bytes = await readFile(archivePath);
  bytes.write('"size"', bytes.indexOf('"sixe"'));
  await writeFile(archivePath, bytes);
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "fingerprint-mismatch",
    path: archivePath,
    detail: expect.stringContaining("whole-file SHA-256 mismatch"),
    expected: profile.asar.sha256,
    observed: createHash("sha256").update(bytes).digest("hex"),
  });
});

test("reports a non-object package.json entry as missing", async () => {
  const { paths, profile } = await fixture(await inputs(), {
    transformHeader: (json) =>
      JSON.stringify({ files: { ...JSON.parse(json).files, "package.json": null } }),
  });
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "malformed-input",
    path: join(paths.gameRoot, profile.asar.path),
    detail: expect.stringContaining("missing ASAR entry package.json"),
  });
});

test("reports the archive fingerprint when a package entry gains a stray link", async () => {
  const { paths, profile } = await fixture(await inputs(), {
    transformHeader: (json) => json.replace('"package.json":{', '"package.json":{"linq":"a",'),
  });
  expect((await classifyWithProfile(paths, profile)).status).toBe("clean");
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const bytes = await readFile(archivePath);
  bytes.write('"link"', bytes.indexOf('"linq"'));
  await writeFile(archivePath, bytes);
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "fingerprint-mismatch",
    path: archivePath,
    detail: expect.stringContaining("whole-file SHA-256 mismatch"),
    expected: profile.asar.sha256,
    observed: createHash("sha256").update(bytes).digest("hex"),
  });
});

test.each([
  ["an array", () => []],
  ["an oversized", (entry: object) => ({ ...entry, size: 1.9e9 })],
  ["an unpacked", (entry: object) => ({ ...entry, unpacked: true })],
])("reports %s package.json entry as an invalid packed entry", async (_, edit) => {
  const { paths, profile } = await fixture(await inputs(), {
    transformHeader: (json) => {
      const { files } = JSON.parse(json);
      return JSON.stringify({ files: { ...files, "package.json": edit(files["package.json"]) } });
    },
  });
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "malformed-input",
    path: join(paths.gameRoot, profile.asar.path),
    detail: expect.stringContaining("invalid packed ASAR entry package.json"),
  });
});

test("reports the archive fingerprint when a package entry also becomes a directory", async () => {
  // Accepted divergence: once strict validation finds a header fault, a reachable package's
  // content diagnostics (integrity, JSON, version) yield to the whole-file fingerprint.
  const { paths, profile } = await fixture(await inputs());
  const archivePath = join(paths.gameRoot, profile.asar.path);
  const bytes = await readFile(archivePath);
  const at = bytes.indexOf('"integrity":', bytes.indexOf('"package.json":{'));
  bytes.write('"files"    :', at);
  await writeFile(archivePath, bytes);
  expect(await classifyWithProfile(paths, profile)).toEqual({
    status: "refused",
    reason: "fingerprint-mismatch",
    path: archivePath,
    detail: expect.stringContaining("whole-file SHA-256 mismatch"),
    expected: profile.asar.sha256,
    observed: createHash("sha256").update(bytes).digest("hex"),
  });
});

test("reports a game version mismatch before any fingerprint", async () => {
  const { paths, profile } = await fixture(await inputs());
  const executable = { ...profile.executable, sha256: "0".repeat(64) };
  expect(
    await classifyWithProfile(paths, { ...profile, gameVersion: "9.9.9", executable }),
  ).toEqual({
    status: "refused",
    reason: "unsupported-identity",
    path: join(paths.gameRoot, profile.asar.path),
    detail: "game version mismatch",
    expected: "9.9.9",
    observed: "0.0.1",
  });
});

test("refuses a pinned executable whose integrity resource disagrees with the header", async () => {
  const { paths, profile } = await fixture(await inputs(), { badIntegrity: true });
  expect(await classifyWithProfile(paths, profile)).toMatchObject({
    status: "refused",
    reason: "integrity-mismatch",
    path: join(paths.gameRoot, profile.executable.path),
    expected: profile.asar.headerJsonSha256,
    observed: "0".repeat(64),
  });
});

test("refuses a missing or ambiguous manifest", async () => {
  const paths = await inputs();
  expect(await classifyPreflight(paths)).toMatchObject({
    status: "refused",
    reason: "missing-input",
    path: paths.manifestPath,
  });
  await writeFile(
    paths.manifestPath,
    '"AppState" { "appid" "940230" "AppID" "940230" "buildid" "27160664" }',
  );
  expect(await classifyPreflight(paths)).toMatchObject({
    status: "refused",
    reason: "malformed-input",
    path: paths.manifestPath,
  });
});

const { openOverride } = vi.hoisted(() => ({ openOverride: vi.fn() }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: (...args: Parameters<typeof fs.open>) => openOverride(...args) ?? fs.open(...args),
  };
});

test.each(["clean", "mismatch"])(
  "keeps the manifest classification and clean result when close rejects (%s)",
  async (scenario) => {
    const { paths, profile } = await fixture(await inputs());
    const pinned =
      scenario === "clean" ? profile : { ...profile, steam: { ...profile.steam, appId: "99" } };
    const control = await classifyWithProfile(paths, pinned);
    const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const rejectClose = vi.fn();
    openOverride.mockImplementation((path, flags) => {
      if (path !== resolve(paths.manifestPath) || flags !== "r") return;
      return fs.open(path, flags).then((file) => {
        const close = file.close.bind(file);
        vi.spyOn(file, "close").mockImplementation(async () => {
          await close();
          rejectClose();
          throw new Error("manifest close fault");
        });
        return file;
      });
    });
    try {
      const actual = await classifyWithProfile(paths, pinned);
      expect(rejectClose).toHaveBeenCalledTimes(1);
      expect(actual).toStrictEqual(control);
      if (scenario === "mismatch") {
        expect(actual).toStrictEqual({
          status: "refused",
          reason: "unsupported-identity",
          path: resolve(paths.manifestPath),
          detail: "Steam app ID mismatch",
          expected: "99",
          observed: "1",
        });
      } else {
        expect(actual.status).toBe("clean");
        if (actual.status === "clean") {
          expect(actual.release).toStrictEqual({
            gameVersion: "0.0.1",
            platform: "win32",
            arch: "x64",
            appId: "1",
            buildId: "2",
          });
          expect(actual.bindings).toHaveLength(23);
        }
      }
    } finally {
      openOverride.mockReset();
    }
  },
);

test("classifies headers with deep directories and deep package metadata", async () => {
  const depth = 100_000;
  const tree = `${'{"files":{"d":'.repeat(depth)}{"files":{}}${"}}".repeat(depth)}`;
  const metadata = `${"[".repeat(depth)}${"]".repeat(depth)}`;
  const { paths, profile } = await fixture(await inputs(), {
    transformHeader: (json) =>
      json
        .replace('"package.json":{', `"package.json":{"extra":${metadata},`)
        .replace('{"files":{', `{"files":{"deep":${tree},`),
  });
  const result = await classifyWithProfile(paths, profile);
  expect(result.status).toBe("clean");
});

test("verifies a pinned Mac image independently of binding cardinality", async () => {
  const original = await inputs();
  const gameRoot = await realpath(original.gameRoot);
  const paths = { gameRoot, manifestPath: join(gameRoot, "manifest.acf") };
  const { profile: base } = await fixture(paths, { duplicate: true });
  const bundle = "Geoplanetical.app";
  const executable = Buffer.alloc(8);
  executable.writeUInt32LE(0xfeedfacf);
  executable.writeUInt32LE(0x0100000c, 4);
  function pin(name: string, bytes: Buffer) {
    return {
      path: join(bundle, name),
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }
  const profile = {
    ...base,
    platform: "darwin",
    arch: "arm64",
    executable: { ...pin("executable", executable), peMachine: 0 },
    asar: { ...base.asar, path: join(bundle, base.asar.path) },
    looseWorker: { ...base.looseWorker, path: join(bundle, base.looseWorker.path) },
    bundle: {
      path: bundle,
      installDirectory: "Geoplanetical",
      plist: pin("plist", Buffer.from("P")),
      seal: pin("seal", Buffer.from("S")),
    },
  } as const;

  for (const [source, target] of [
    [base.asar.path, profile.asar.path],
    [base.looseWorker.path, profile.looseWorker.path],
  ] as const) {
    await mkdir(dirname(join(gameRoot, target)), { recursive: true });
    await rename(join(gameRoot, source), join(gameRoot, target));
  }
  const manifest = '"AppState" { "appid" "1" "buildid" "2" "installdir" "Geoplanetical" }';
  await writeFile(paths.manifestPath, manifest);
  await writeFile(join(gameRoot, profile.executable.path), executable);
  await writeFile(join(gameRoot, profile.bundle.plist.path), "P");
  await writeFile(join(gameRoot, profile.bundle.seal.path), "S");
  const signature = vi.fn(async () => {});
  const verify = () => verifyMacBaseline(paths, profile, signature);
  const fingerprint = ({ sizeBytes, sha256 }: { sizeBytes: number; sha256: string }) => ({
    sizeBytes,
    sha256,
  });
  expect(await verify()).toEqual({
    build: {
      keyVersion: 1,
      gameVersion: base.gameVersion,
      store: { kind: "steam", appId: "1", buildId: "2" },
      target: { platform: "darwin", arch: "arm64" },
      pristine: {
        executable: fingerprint(profile.executable),
        asar: fingerprint(profile.asar),
        worker: fingerprint(profile.looseWorker),
        plist: fingerprint(profile.bundle.plist),
        seal: fingerprint(profile.bundle.seal),
      },
    },
    asarHeaderSha256: profile.asar.headerJsonSha256,
  });
  expect(signature).toHaveBeenCalledWith(join(gameRoot, bundle));
  expect(await verifyMacBaseline(paths, { ...profile, gameVersion: "9.9.9" }, signature)).toEqual({
    reason: "unsupported-identity",
  });

  signature.mockRejectedValueOnce(
    new CodeSignatureError("verify", join(gameRoot, bundle), { code: 1 }),
  );
  expect(await verify()).toEqual({ reason: "input-changed" });
  await writeFile(paths.manifestPath, manifest.replace('"2"', '"3"'));
  expect(await verify()).toEqual({ reason: "unsupported-identity" });
  await writeFile(paths.manifestPath, manifest);
  await writeFile(join(gameRoot, profile.bundle.plist.path), "X");
  expect(await verify()).toEqual({ reason: "fingerprint-mismatch" });
  executable.writeUInt32LE(0x01000007, 4);
  await writeFile(join(gameRoot, profile.executable.path), executable);
  expect(await verify()).toEqual({ reason: "unsupported-identity" });
});
