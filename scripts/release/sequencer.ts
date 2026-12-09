import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { bindingArtifact, releaseImageFilename, resultKind } from "@geomodforge/contracts";
import { composeReleaseImage } from "@geomodforge/release";
import { artifactFlag, releaseDestination } from "../artifact-inputs.ts";

type runChild = (script: string, args: readonly string[]) => void | Promise<void>;
export type observeComposition = (artifacts: {
  packPath: string;
  reportPath: string;
  realmDirectory: string;
  imagePath: string;
}) => void | Promise<void>;

export async function sequenceRelease(
  fixtures: string,
  selection: string,
  output: string,
  runChild: runChild,
  observe?: observeComposition,
) {
  const destination = await releaseDestination(fixtures, selection, output);
  const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (existing) throw new Error("output already exists");
  const scratch = await mkdtemp(join(dirname(destination), ".geomodforge-release-"));
  const bindings = join(scratch, "bindings");
  const realmDirectory = join(scratch, "realms");
  const packPath = join(bindings, bindingArtifact.pack);
  const reportPath = join(bindings, bindingArtifact.report);
  try {
    await runChild("scripts/generate-bindings.ts", [
      `--${artifactFlag.fixturesRoot}`,
      fixtures,
      `--${artifactFlag.selectionFile}`,
      selection,
      `--${artifactFlag.outDir}`,
      bindings,
    ]);
    await runChild("scripts/build-runtime.ts", [
      `--${artifactFlag.pack}`,
      packPath,
      `--${artifactFlag.report}`,
      reportPath,
      `--${artifactFlag.outDir}`,
      realmDirectory,
    ]);
    const records = await readdir(realmDirectory, { withFileTypes: true });
    const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));
    const composed = composeReleaseImage({
      pack: await json(packPath),
      report: await json(reportPath),
      realms: await Promise.all(
        records
          .filter((entry) => entry.isFile() && entry.name.endsWith(bindingArtifact.realmData))
          .map(({ name }) => json(join(realmDirectory, name))),
      ),
    });
    if (composed.kind !== resultKind.ok)
      throw new Error(`${composed.diagnostic.code} ${composed.diagnostic.message}`);
    const staged = join(scratch, releaseImageFilename);
    await writeFile(staged, composed.value, { flag: "wx" });
    await observe?.({ packPath, reportPath, realmDirectory, imagePath: staged });
    await mkdir(destination);
    try {
      await rename(staged, join(destination, releaseImageFilename));
    } catch (error) {
      await rmdir(destination);
      throw error;
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
