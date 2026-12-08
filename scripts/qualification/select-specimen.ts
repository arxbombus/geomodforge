import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { inventory } from "./inventory.ts";
import { fixedPath, formatRefusal, Refusal, rejectBackup, vendorLayout } from "./paths.ts";
import { decodeBaseline, decodeVerified, selectSpecimen } from "./selection.ts";

const refusalCodes = new Set([
  "unsupported-identity",
  "fingerprint-mismatch",
  "integrity-mismatch",
  "missing-input",
  "malformed-input",
  "unreadable-input",
  "input-changed",
]);

async function recordBaseline(root: string) {
  const layout = await vendorLayout(root);
  const captured = await inventory(layout, "vendor");
  const result = await promisify(execFile)(process.execPath, [
    join(import.meta.dirname, "../check-preflight.ts"),
    "--mac-baseline",
    "--game-root",
    layout.gameRoot,
    "--manifest-path",
    layout.manifestPath,
  ]).catch((error: { code?: number; stderr?: string }) => {
    const code = error.stderr?.trim();
    throw new Refusal(
      error.code === 1 && code && refusalCodes.has(code) ? code : "preflight-failed",
      "vendor",
    );
  });
  let value: unknown;
  try {
    value = JSON.parse(result.stdout);
  } catch {
    throw new Refusal("invalid-baseline", "vendor");
  }
  const verified = decodeVerified(value, "vendor");
  await vendorLayout(root);
  await captured.verify();
  return { ...verified, entries: captured.entries, inventorySha256: captured.inventorySha256 };
}

async function readBaseline(input: string) {
  // Checks the supplied components before normalization can drop them, then the resolved file
  // and its ancestors, all before the file is opened.
  rejectBackup(input, "baseline");
  const path = resolve(input);
  await fixedPath(path, "baseline", false);
  return readFile(path);
}

async function main() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Refusal("unsupported-host", "command");
  const [command, ...args] = process.argv.slice(2);
  let parsed: ReturnType<
    typeof parseArgs<{
      options: typeof options;
    }>
  >;
  const options = {
    "steamapps-root": { type: "string", multiple: true },
    "fixtures-root": { type: "string" },
    "run-id": { type: "string" },
    "baseline-file": { type: "string" },
    "baseline-sha256": { type: "string" },
  } as const;
  try {
    parsed = parseArgs({ args, options });
  } catch {
    throw new Refusal("invalid-arguments", "command");
  }
  const {
    "steamapps-root": libraries,
    "fixtures-root": fixtures,
    "run-id": run,
    "baseline-file": file,
    "baseline-sha256": pin,
  } = parsed.values;
  if (
    command === "record-baseline" &&
    libraries?.length === 1 &&
    libraries[0] &&
    fixtures === undefined &&
    run === undefined &&
    file === undefined &&
    pin === undefined
  ) {
    return recordBaseline(libraries[0]);
  }
  if (
    command === "select" &&
    libraries?.length &&
    libraries.every(Boolean) &&
    fixtures &&
    run &&
    file &&
    pin
  ) {
    return selectSpecimen(fixtures, run, libraries, decodeBaseline(await readBaseline(file), pin));
  }
  throw new Refusal("invalid-arguments", "command");
}

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  console.error(formatRefusal(error));
  process.exitCode = 1;
}
