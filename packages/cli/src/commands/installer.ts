import {
  installerCommand as command,
  installerFlag as flag,
  macBundleName,
} from "@geomodforge/contracts";
import { install, restore, status } from "@geomodforge/installer";
import { report, usage } from "../reporting/output.js";

const targetArgs = {
  [flag.bundle]: { type: "string", required: true, description: `Explicit ${macBundleName}` },
  [flag.manifest]: { type: "string", required: true, description: "Paired Steam manifest" },
} as const;

type context = {
  values: Partial<Record<(typeof flag)[keyof typeof flag], unknown>>;
  positionals: string[];
  rest: string[];
};

export function installerCommands(exit: (code: number) => void) {
  function run(operation: (typeof command)[keyof typeof command]) {
    return async ({ values, positionals, rest }: context) => {
      const bundlePath = values[flag.bundle];
      const manifestPath = values[flag.manifest];
      const imagePath = values[flag.image];
      if (positionals.length !== 1 || rest.length) return exit(usage("Unexpected arguments"));
      if (
        typeof bundlePath !== "string" ||
        !bundlePath ||
        typeof manifestPath !== "string" ||
        !manifestPath
      )
        return exit(usage("Supply nonempty bundle and manifest paths"));
      const target = { bundlePath, manifestPath };
      if (operation === command.install) {
        if (typeof imagePath !== "string" || !imagePath)
          return exit(usage("Supply a nonempty image path"));
        return exit(report(await install({ ...target, imagePath })));
      }
      return exit(report(await (operation === command.status ? status : restore)(target)));
    };
  }
  return {
    [command.status]: {
      name: command.status,
      description: "Inspect an explicit game bundle",
      args: targetArgs,
      run: run(command.status),
    },
    [command.install]: {
      name: command.install,
      description: "Install an approved release image",
      args: {
        ...targetArgs,
        [flag.image]: {
          type: "string",
          required: true,
          description: "Local release image",
        } as const,
      },
      run: run(command.install),
    },
    [command.restore]: {
      name: command.restore,
      description: "Restore the verified original bundle",
      args: targetArgs,
      run: run(command.restore),
    },
  };
}
