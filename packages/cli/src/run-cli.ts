import { readFileSync } from "node:fs";
import { Ansis } from "ansis";
import { cli, isArgsValidationError, isCommandNotFoundError } from "gunshi";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

export async function runCli(args: string[]) {
  try {
    await cli(
      args.length ? args : ["--help"],
      {
        name: "geomodkit",
        description:
          "Geoplanetical ModKit author tools. Players should run pnpm run installer --help.",
      },
      {
        name: "geomodkit",
        version,
        strict: true,
        renderValidationErrors: null,
        subCommands: {
          init: { description: "Create a mod project" },
          check: { description: "Validate a mod project" },
          build: { description: "Build a mod package" },
          dev: { description: "Watch a mod project" },
        },
      },
    );
    return 0;
  } catch (error) {
    const failures = error instanceof AggregateError ? error.errors : [error];
    if (
      !failures.length ||
      !failures.every(
        (failure) => isArgsValidationError(failure) || isCommandNotFoundError(failure),
      )
    ) {
      throw error;
    }

    const message = failures.map((failure) => failure.message.replace(/[\r\n]+/g, " ")).join(". ");
    const color = new Ansis(process.stderr.isTTY ? undefined : 0);
    process.stderr.write(`${color.red("Error")} [usage] ${message}. Run geomodkit --help.\n`);
    return 2;
  }
}
