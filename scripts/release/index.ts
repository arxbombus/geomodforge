import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { artifactFlag } from "../artifact-inputs.ts";
import { sequenceRelease } from "./sequencer.ts";

try {
  const { values } = parseArgs({
    options: {
      [artifactFlag.fixturesRoot]: { type: "string" },
      [artifactFlag.selectionFile]: { type: "string" },
      [artifactFlag.outDir]: { type: "string" },
    },
  });
  const {
    [artifactFlag.fixturesRoot]: fixtures,
    [artifactFlag.selectionFile]: selection,
    [artifactFlag.outDir]: output,
  } = values;
  if (!fixtures || !selection || !output) throw new Error("missing arguments");
  await sequenceRelease(fixtures, selection, output, (script, args) => {
    const child = spawnSync(process.execPath, [script, ...args], { stdio: "inherit" });
    if (child.error) throw child.error;
    if (child.status !== 0) {
      process.exitCode = child.status ?? 1;
      throw new Error(`${script} failed`);
    }
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode ||= 1;
}
