import { parseArgs } from "node:util";
import { classifyPreflight } from "../packages/adapter/src/release/read-only-preflight.ts";

try {
  const { values } = parseArgs({
    options: { "game-root": { type: "string" }, "manifest-path": { type: "string" } },
  });
  const gameRoot = values["game-root"];
  const manifestPath = values["manifest-path"];
  if (!gameRoot || !manifestPath)
    throw new Error("Usage: check-preflight.ts --game-root <path> --manifest-path <path>");
  const result = await classifyPreflight({ gameRoot, manifestPath });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.status === "clean" ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
