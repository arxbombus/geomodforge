import { cli, isArgsValidationError, isCommandNotFoundError } from "gunshi";
import { renderHeader } from "gunshi/renderer";
import { usage } from "../reporting/output.js";
import { installerCommands } from "./installer.js";

export async function runCli(args: string[], version: string) {
  let exitCode = 0;
  const installer = installerCommands((code) => {
    exitCode = code;
  });
  try {
    await cli(
      args.length ? args : ["--help"],
      {
        name: "geomodforge",
        description: "Geo ModForge author tools. Players should run pnpm run installer --help.",
      },
      {
        name: "geomodforge",
        version,
        strict: true,
        renderValidationErrors: null,
        renderHeader: async (context) =>
          context.name !== undefined && Object.hasOwn(installer, context.name)
            ? ""
            : renderHeader(context),
        subCommands: {
          ...installer,
          init: { description: "Create a mod project" },
          check: { description: "Validate a mod project" },
          build: { description: "Build a mod package" },
          dev: { description: "Watch a mod project" },
        },
      },
    );
    return exitCode;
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
    return usage(message);
  }
}
