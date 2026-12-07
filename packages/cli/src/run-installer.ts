import { Ansis } from "ansis";
import { cli, isArgsValidationError, isCommandNotFoundError } from "gunshi";
import { classifyPreflight } from "../../adapter/src/release/read-only-preflight.ts";
import { withInstallTarget } from "../../adapter/src/transaction/install-transaction.ts";

export async function runInstaller(args: string[]) {
  const color = new Ansis(process.stderr.isTTY ? undefined : 0);
  function usage(message: string) {
    process.stderr.write(
      `${color.red("Error")} [usage] ${message} Run pnpm run installer --help.\n`,
    );
    return 2;
  }
  if (args.some((arg) => arg.startsWith("--check-only="))) {
    return usage("Use the bare --check-only flag.");
  }
  const inputArgs = {
    "game-root": { type: "string", required: true, description: "Game directory" },
    "manifest-path": { type: "string", required: true, description: "Steam app manifest" },
  } as const;
  type values = { "game-root": string; "manifest-path": string; "check-only"?: boolean };
  let exitCode = 0;
  async function run(values: values, install: boolean) {
    if (!values["game-root"] || !values["manifest-path"] || (install && !values["check-only"])) {
      exitCode = usage("Supply both target flags and use --check-only with install.");
      return;
    }
    const inputs = { gameRoot: values["game-root"], manifestPath: values["manifest-path"] };
    const result = install
      ? await withInstallTarget(inputs, async ({ preflight }) => ({
          ...preflight,
          status: "ready" as const,
        }))
      : await classifyPreflight(inputs);
    console.log(JSON.stringify(result, null, 2));
    exitCode = result.status === "refused" ? 1 : 0;
  }
  try {
    await cli(
      args.length ? args : ["--help"],
      {
        name: "installer",
        description: "Geoplanetical ModKit installer preflight",
      },
      {
        name: "installer",
        strict: true,
        renderHeader: null,
        renderValidationErrors: null,
        subCommands: {
          status: {
            description: "Classify a game installation",
            args: inputArgs,
            run: ({ values }) => run(values as values, false),
          },
          install: {
            description: "Check installer readiness",
            args: {
              ...inputArgs,
              "check-only": { type: "boolean", description: "Check readiness" },
            },
            run: ({ values }) => run(values as values, true),
          },
        },
      },
    );
    return exitCode;
  } catch (error) {
    const failures = error instanceof AggregateError ? error.errors : [error];
    if (
      failures.length &&
      failures.every((failure) => isArgsValidationError(failure) || isCommandNotFoundError(failure))
    ) {
      return usage(failures.map((failure) => failure.message.replace(/[\r\n]+/g, " ")).join(". "));
    }
    process.stderr.write(
      `${color.red("Error")} ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 1;
  }
}
