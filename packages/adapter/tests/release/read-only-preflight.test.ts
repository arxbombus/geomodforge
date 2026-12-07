import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { packedPaths } from "../../src/release/binding-catalog.ts";
import { classifyPreflight, classifyWithProfile } from "../../src/release/read-only-preflight.ts";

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
