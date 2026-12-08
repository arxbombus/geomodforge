import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { generateBindings } from "@geomodforge/bindings";
import { bindingArtifact } from "@geomodforge/contracts";
import { fixtureLayout, masterName, rejectBackup } from "./qualification/paths.ts";
import { decodeVerified } from "./qualification/selection.ts";

const invalidCommand = "binding/invalid-command";

async function run() {
  const { values } = parseArgs({
    options: {
      "fixtures-root": { type: "string" },
      "selection-file": { type: "string" },
      "out-dir": { type: "string" },
    },
  });
  const { "fixtures-root": fixtures, "selection-file": selectionFile, "out-dir": output } = values;
  if (!fixtures || !selectionFile || !output) throw new Error("missing arguments");
  rejectBackup(fixtures, "fixtures");
  rejectBackup(selectionFile, "command");
  rejectBackup(output, "command");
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
  const destination = resolve(output);
  const parent = await realpath(dirname(destination));
  const outside = relative(root, join(parent, basename(destination)));
  if (!(outside === ".." || outside.startsWith(`..${sep}`) || isAbsolute(outside)))
    throw new Error("output overlaps inputs");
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
