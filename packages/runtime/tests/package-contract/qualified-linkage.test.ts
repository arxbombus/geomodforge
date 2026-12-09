import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  nativePackage,
  qualificationRunnerOption,
  rendererLinkage,
  rendererRoleRows,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";

const root = new URL("../../../../", import.meta.url);
const runtime = new URL("../../dist/", import.meta.url);
const frozen = new URL("../fixtures/qualified-macos-1-2-2/", import.meta.url);

test("the qualified Mac linkage matches fresh bytes and both native fixture host graphs", async () => {
  const qualification = JSON.parse(await readFile(new URL("qualification.json", frozen), "utf8"));
  if (qualification.ac5Refresh)
    expect(qualification.ac5Refresh.linkage).toEqual(qualification.linkage);
  const files = {
    worker: nativePackage.worker,
    renderer: rendererLinkage.manifest,
  } as const;
  for (const [kind, name] of Object.entries(files)) {
    const golden = await readFile(new URL(name, frozen));
    expect(createHash("sha256").update(golden).digest("hex")).toBe(qualification.linkage[kind]);
    expect(await readFile(new URL(`${rendererLinkage.directory}/${name}`, runtime))).toEqual(
      golden,
    );
  }

  const linkage = JSON.parse(await readFile(new URL(files.renderer, frozen), "utf8"));
  const hostKeys = new Set(
    linkage.imports.map(
      ({ specifier, name, hostKey }: { specifier: string; name: string; hostKey: string }) => {
        expect(hostKey).toBe(rendererLinkage.hostKey(specifier, name));
        return hostKey;
      },
    ),
  );
  const scratch = await mkdtemp(join(tmpdir(), "geomodforge-qualified-linkage-"));
  try {
    for (const [owner, option] of Object.entries({
      primary: [],
      secondary: [qualificationRunnerOption.secondOwner],
    })) {
      const destination = join(scratch, owner);
      const result = spawnSync(
        process.execPath,
        ["scripts/build-qualification-mod.ts", fileURLToPath(runtime), destination, ...option],
        { cwd: root, encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(await readFile(join(destination, files.worker))).toEqual(
        await readFile(new URL(files.worker, frozen)),
      );
      const qualifiedFixtures = qualification.ac5Refresh?.fixtures ?? qualification.fixtures;
      const inventory: { path: string; sizeBytes: number; sha256: string }[] =
        qualifiedFixtures[owner].files;
      for (const { path, sizeBytes, sha256 } of inventory) {
        const bytes = await readFile(join(destination, path));
        expect(bytes.length, path).toBe(sizeBytes);
        expect(createHash("sha256").update(bytes).digest("hex"), path).toBe(sha256);
      }
      const script = await readFile(join(destination, rendererRoleRows.script.path), "utf8");
      const specifiers = Object.values(rendererLinkage.specifiers);
      const keys = Array.from(script.matchAll(/"([^"\n]+:[^"\n]+)"/g), ([, key]) => key).filter(
        (key) => specifiers.some((specifier) => key?.startsWith(`${specifier}:`)),
      );
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) expect(hostKeys.has(key)).toBe(true);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 15_000);
