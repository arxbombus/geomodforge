import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  availabilityKind,
  bindingArtifact,
  capabilityId,
  createBindingKey,
  releaseCode,
  runtimeRealms,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { artifactFlag } from "../artifact-inputs.ts";

test.each([false, true])(
  "cleans scratch after failed runtime or duplicate output (duplicate=%s)",
  async (duplicate) => {
    const root = await mkdtemp(join(tmpdir(), "geomodforge-sequencer-"));
    try {
      const fixtures = join(root, "fixtures");
      const selection = join(root, "selection.json");
      const output = join(root, "output");
      await mkdir(fixtures);
      await writeFile(selection, "{}");
      const key = createBindingKey();
      const available = { kind: availabilityKind.available };
      const bindings = {
        [bindingArtifact.pack]: { key, boot: {}, capabilities: {} },
        [bindingArtifact.report]: {
          key,
          bootstrap: available,
          capabilities: { [capabilityId.treasury]: available },
        },
      };
      const realms = Object.fromEntries(
        [...runtimeRealms, runtimeRealms[0]].map((realm, index) => [
          `${index}${bindingArtifact.realmData}`,
          { label: { key, realm }, code: "runtime", snippets: {} },
        ]),
      );
      const preload = `import childProcess from "node:child_process";
        import { syncBuiltinESMExports } from "node:module";
        import { mkdirSync, writeFileSync } from "node:fs";
        import { join } from "node:path";
        childProcess.spawnSync = (_node, [script, ...args]) => {
          const generator = script.endsWith("generate-bindings.ts");
          if (!generator && !${duplicate}) return { status: 7 };
          const directory = args[args.indexOf("--${artifactFlag.outDir}") + 1];
          const files = generator ? ${JSON.stringify(bindings)} : ${JSON.stringify(realms)};
          mkdirSync(directory);
          for (const [name, value] of Object.entries(files))
            writeFileSync(join(directory, name), JSON.stringify(value));
          return { status: 0 };
        };
        syncBuiltinESMExports();`;
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          `data:text/javascript,${encodeURIComponent(preload)}`,
          "scripts/release/index.ts",
          `--${artifactFlag.fixturesRoot}`,
          fixtures,
          `--${artifactFlag.selectionFile}`,
          selection,
          `--${artifactFlag.outDir}`,
          output,
        ],
        { encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(duplicate ? 1 : 7);
      expect(result.stderr).toContain(
        duplicate ? releaseCode.duplicateRealm : "build-runtime.ts failed",
      );
      expect((await readdir(root)).sort()).toEqual(["fixtures", "selection.json"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
