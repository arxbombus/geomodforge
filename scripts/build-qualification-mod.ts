import { fileURLToPath } from "node:url";
import { buildMod } from "@geomodforge/authoring";
import { qualificationRunnerOption, resultKind } from "@geomodforge/contracts";

const { noCss, secondOwner } = qualificationRunnerOption;
const [runtimeDirectory, destination, option, ...extra] = process.argv.slice(2);
if (
  !runtimeDirectory ||
  !destination ||
  (option && option !== noCss && option !== secondOwner) ||
  extra.length
)
  throw new Error(
    `Usage: build-qualification-mod <runtime-directory> <fresh-destination> [${noCss} | ${secondOwner}]`,
  );

const alternate = option === secondOwner;
const fixture = new URL("../packages/authoring/fixtures/qualification/", import.meta.url);
const outcome = await buildMod({
  projectDirectory: fileURLToPath(alternate ? new URL("second-owner/", fixture) : fixture),
  tsxEntry: alternate ? "page.tsx" : "src/qualification-panel.tsx",
  ...(option ? {} : { cssEntry: "src/qualification-panel.css" }),
  runtimeDirectory,
  destination,
});
if (outcome.kind !== resultKind.ok) {
  console.error(outcome.diagnostic.message);
  process.exitCode = 1;
}
