import { runInstaller } from "../packages/cli/src/run-installer.ts";

process.exitCode = await runInstaller(process.argv.slice(2));
