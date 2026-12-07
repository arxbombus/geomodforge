import { Ansis } from "ansis";
import { cli, isArgsValidationError, isCommandNotFoundError } from "gunshi";
import { selectInstallPlatform } from "../../adapter/src/platform/install-platform.ts";
import { classifyPreflight } from "../../adapter/src/release/read-only-preflight.ts";
import {
  classifyInstallTarget,
  withInstallTarget,
} from "../../adapter/src/transaction/install-transaction.ts";

import { publishInstallTransaction } from "../../adapter/src/transaction/publish-install-transaction.ts";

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
  const targetFlags = ["--game-root", "--manifest-path"];
  const hasExplicitTarget = targetFlags.some((flag) =>
    args.some((arg) => arg === flag || arg.startsWith(`${flag}=`)),
  );
  if (
    targetFlags.some((flag) =>
      args.some((arg, index) => arg === `${flag}=` || (arg === flag && args[index + 1] === "")),
    )
  ) {
    return usage("Target flag values must be nonempty.");
  }
  const platform = selectInstallPlatform();
  const discover =
    platform && "discoverSteamTarget" in platform ? platform.discoverSteamTarget : undefined;
  const inputArgs = {
    "game-root": { type: "string", required: !discover, description: "Game directory" },
    "manifest-path": { type: "string", required: !discover, description: "Steam app manifest" },
  } as const;
  type values = { "game-root"?: string; "manifest-path"?: string; "check-only"?: boolean };
  let exitCode = 0;
  async function run(values: values, positionals: string[], rest: string[], install: boolean) {
    if (positionals.length !== 1 || rest.length) {
      exitCode = usage("Unexpected positional arguments.");
      return;
    }
    const gameRoot = values["game-root"];
    const manifestPath = values["manifest-path"];
    if ((!gameRoot || !manifestPath) && (!discover || hasExplicitTarget)) {
      exitCode = usage("Supply both target flags.");
      return;
    }
    const inputs = gameRoot && manifestPath ? { gameRoot, manifestPath } : await discover?.();
    if (!inputs) throw new Error("No installer target found.");
    const result = install
      ? values["check-only"]
        ? await withInstallTarget(inputs, async ({ preflight }) => ({
            ...preflight,
            status: "ready" as const,
          }))
        : await publishInstallTransaction(inputs)
      : discover && platform
        ? await classifyInstallTarget(inputs, platform)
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
            run: ({ values, positionals, rest }) => run(values as values, positionals, rest, false),
          },
          install: {
            description: "Install into a checked game directory",
            args: {
              ...inputArgs,
              "check-only": { type: "boolean", description: "Check readiness" },
            },
            run: ({ values, positionals, rest }) => run(values as values, positionals, rest, true),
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
