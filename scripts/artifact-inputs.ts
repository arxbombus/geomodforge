import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { rejectBackup } from "./qualification/paths.ts";

export const artifactFlag = {
  fixturesRoot: "fixtures-root",
  selectionFile: "selection-file",
  outDir: "out-dir",
  pack: "pack",
  report: "report",
  nativeCommands: "native-commands",
} as const;

export async function releaseDestination(fixtures: string, selection: string, output: string) {
  rejectBackup(fixtures, "fixtures");
  rejectBackup(selection, "command");
  rejectBackup(output, "command");
  const root = await realpath(resolve(fixtures));
  const destination = resolve(output);
  const parent = await realpath(dirname(destination));
  const canonical = join(parent, basename(destination));
  rejectBackup(root, "fixtures");
  rejectBackup(await realpath(selection), "command");
  rejectBackup(canonical, "command");
  const outside = relative(root.toLowerCase(), canonical.toLowerCase());
  if (!(outside === ".." || outside.startsWith(`..${sep}`) || isAbsolute(outside)))
    throw new Error("output overlaps inputs");
  return canonical;
}
