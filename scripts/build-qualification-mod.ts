import { fileURLToPath } from "node:url";
import { buildMod } from "@geomodforge/authoring";
import { qualificationRunnerOption, resultKind } from "@geomodforge/contracts";

const { noCss } = qualificationRunnerOption;
const [runtimeDirectory, destination, option, ...extra] = process.argv.slice(2);
if (!runtimeDirectory || !destination || (option && option !== noCss) || extra.length)
  throw new Error(
    `Usage: build-qualification-mod <runtime-directory> <fresh-destination> [${noCss}]`,
  );

const outcome = await buildMod({
  projectDirectory: fileURLToPath(
    new URL("../packages/authoring/fixtures/qualification", import.meta.url),
  ),
  tsxEntry: "src/qualification-panel.tsx",
  ...(option === noCss ? {} : { cssEntry: "src/qualification-panel.css" }),
  runtimeDirectory,
  destination,
});
if (outcome.kind !== resultKind.ok) {
  console.error(outcome.diagnostic.message);
  process.exitCode = 1;
}
