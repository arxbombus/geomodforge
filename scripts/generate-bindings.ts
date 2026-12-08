import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { generateBindings } from "@geomodforge/bindings";
import { bindingArtifact } from "@geomodforge/contracts";
import { artifactFlag, releaseDestination } from "./artifact-inputs.ts";
import { fixtureLayout, masterName } from "./qualification/paths.ts";
import { decodeVerified } from "./qualification/selection.ts";

const invalidCommand = "binding/invalid-command";

async function run() {
  const { values } = parseArgs({
    options: {
      [artifactFlag.fixturesRoot]: { type: "string" },
      [artifactFlag.selectionFile]: { type: "string" },
      [artifactFlag.outDir]: { type: "string" },
    },
  });
  const {
    [artifactFlag.fixturesRoot]: fixtures,
    [artifactFlag.selectionFile]: selectionFile,
    [artifactFlag.outDir]: output,
  } = values;
  if (!fixtures || !selectionFile || !output) throw new Error("missing arguments");
  const destination = await releaseDestination(fixtures, selectionFile, output);
  const root = resolve(fixtures);
  const selected = JSON.parse(await readFile(selectionFile, "utf8"));
  const verified = decodeVerified(selected, "pristine");
  const layout = await fixtureLayout(join(root, masterName), "pristine");
  if (
    typeof selected.inventorySha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(selected.inventorySha256) ||
    selected.pristine?.gameRoot !== relative(root, layout.gameRoot) ||
    selected.pristine?.manifestPath !== relative(root, layout.manifestPath)
  )
    throw new Error("invalid selection");
  const generated = await generateBindings({ ...verified, bundleRoot: layout.bundle });
  if (generated.kind !== "ok") {
    process.stderr.write(`${generated.diagnostic.code} ${generated.diagnostic.message}\n`);
    process.exitCode = 1;
    return;
  }
  await mkdir(destination);
  await writeFile(
    join(destination, bindingArtifact.pack),
    `${JSON.stringify(generated.value.pack)}\n`,
  );
  await writeFile(
    join(destination, bindingArtifact.report),
    `${JSON.stringify(generated.value.report)}\n`,
  );
}

run().catch(() => {
  process.stderr.write(
    `${invalidCommand} Inspect the selection, fixtures root and output destination\n`,
  );
  process.exitCode = 1;
});
