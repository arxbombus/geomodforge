import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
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
