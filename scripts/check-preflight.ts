import { parseArgs } from "node:util";
import {
  classifyPreflight,
  verifyMacBaseline,
} from "../packages/adapter/src/release/read-only-preflight.ts";

let baseline = process.argv.includes("--mac-baseline");
try {
  const { values } = parseArgs({
    options: {
      "mac-baseline": { type: "boolean" },
      "game-root": { type: "string" },
      "manifest-path": { type: "string" },
    },
  });
  const gameRoot = values["game-root"];
  const manifestPath = values["manifest-path"];
  if (!gameRoot || !manifestPath)
    throw new Error("Usage: check-preflight.ts --game-root <path> --manifest-path <path>");
  baseline = values["mac-baseline"] === true;
  if (baseline) {
    const result = await verifyMacBaseline({ gameRoot, manifestPath });
    if ("reason" in result) {
      console.error(result.reason);
      process.exitCode = 1;
    } else {
      console.log(JSON.stringify(result));
    }
  } else {
    const result = await classifyPreflight({ gameRoot, manifestPath });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.status === "clean" ? 0 : 1;
  }
} catch (error) {
  console.error(
    baseline ? "malformed-input" : error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
}
