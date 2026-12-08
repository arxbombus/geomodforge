import { readFile, writeFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { generateForTarget } from "../src/generate-bindings.js";
import { inspectPath } from "../src/source/macos/inspect-path.js";
import { openSources } from "../src/source/macos/open-sources.js";
import { digest, fixture } from "./fixture.js";

test("emits identical pack and report bytes from independent miniature copies", async () => {
  const copies: string[][] = [];
  for (const _copy of [0, 1]) {
    await fixture(async ({ inputs, target }) => {
      const result = await generateForTarget(inputs, target);
      if (result.kind !== "ok") throw new Error(JSON.stringify(result));
      const key = JSON.stringify({
        build: inputs.build,
        generatorRevision: "5",
        bindingSchemaVersion: 1,
      });
      const expectedHelpers = JSON.stringify(
        [
          "simulation-mod-scripts",
          "simulation-node-worker",
          "simulation-process-manager",
          "simulation-process",
        ].map((name) => ({
          path: `Contents/Resources/app.asar.unpacked/electron/${name}.js`,
          fingerprint: { sizeBytes: name.length, sha256: digest(name) },
        })),
      );
      const looseHook =
        '{"id":"worker-entry","slot":"worker-entry","source":{"kind":"loose-worker","path":"Contents/Resources/app.asar.unpacked/renderer/simulation-worker.bundle.js"},"startByte":0,"endByte":8,"expectedBytes":"d29ya2VyKCk=","operation":"verify"}';
      expect(result.value.pack.capabilities.treasury?.workerLedger).toEqual(target.workerLedger);
      expect(result.value.pack.boot).not.toHaveProperty("workerLedger");
      const pack = `{"key":${key},"boot":{"hooks":[{"id":"main-scheme","slot":"main-scheme","source":{"kind":"packed","path":"electron/main.js"},"startByte":9,"endByte":15,"expectedBytes":"Ym9vdCgp","operation":"replace"},${looseHook}],"symbolSlots":{"main":{"main-scheme":"boot"},"worker":{"worker-entry":"worker"}},"unpackedEvidence":[]},"capabilities":{"treasury":{"hooks":[{"id":"main-worker-scripts","slot":"main-worker-scripts","source":{"kind":"packed","path":"electron/main.js"},"startByte":16,"endByte":22,"expectedBytes":"ZnVuZCgp","operation":"insert","side":"after"}],"symbolSlots":{},"unpackedEvidence":${expectedHelpers},"workerLedger":${JSON.stringify(target.workerLedger)}}}}\n`;
      const report = `{"key":${key},"bootstrap":{"kind":"available"},"capabilities":{"treasury":{"kind":"available"}}}\n`;
      const actual = [
        `${JSON.stringify(result.value.pack)}\n`,
        `${JSON.stringify(result.value.report)}\n`,
      ];
      expect(actual).toEqual([pack, report]);
      copies.push(actual);
    });
  }
  expect(copies[0]).toEqual(copies[1]);
});

test("refuses keyed output for independent reader disagreement", async () => {
  await fixture(async ({ inputs, target }) => {
    const outcome = await generateForTarget(inputs, target, (bundle, profile) =>
      openSources(bundle, profile, (path) => ({ ...inspectPath(path), packed: () => false })),
    );
    expect(outcome).toMatchObject({
      kind: "failed",
      diagnostic: { code: "binding/reader-disagreement" },
    });
    expect(outcome).not.toHaveProperty("value");
  });
});

test("refuses keyed output for same-size ASAR drift", async () => {
  await fixture(async ({ inputs, target, asarPath }) => {
    const bytes = await readFile(asarPath);
    bytes[bytes.length - 1] = 0;
    await writeFile(asarPath, bytes);
    const outcome = await generateForTarget(inputs, target);
    expect(outcome).toMatchObject({ kind: "failed", diagnostic: { code: "binding/core-drift" } });
    expect(outcome).not.toHaveProperty("value");
  });
});
