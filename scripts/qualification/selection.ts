import { join, relative } from "node:path";
import type { gameBuildKey } from "@geoplanetical-modkit/contracts";
import { inventory, sha256 } from "./inventory.ts";
import { fixtureLayout, fixtureRoot, masterName, Refusal, type role } from "./paths.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function decodeVerified(value: unknown, role: role) {
  const { build, asarHeaderSha256 } = record(value);
  const { keyVersion, gameVersion, store, target, pristine } = record(build);
  const { kind, appId, buildId } = record(store);
  const { platform, arch } = record(target);
  if (
    keyVersion !== 1 ||
    gameVersion !== "1.2.2" ||
    kind !== "steam" ||
    appId !== "940230" ||
    buildId !== "27160664" ||
    platform !== "darwin" ||
    arch !== "arm64" ||
    !digest(asarHeaderSha256)
  ) {
    throw new Refusal("invalid-baseline", role);
  }
  const pins = record(pristine);
  function pin(name: keyof gameBuildKey["pristine"]) {
    const { sizeBytes, sha256 } = record(pins[name]);
    if (
      typeof sizeBytes !== "number" ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      !digest(sha256)
    )
      throw new Refusal("invalid-baseline", role);
    return { sizeBytes, sha256 };
  }
  const verified: gameBuildKey = {
    keyVersion,
    gameVersion,
    store: { kind, appId, buildId },
    target: { platform, arch },
    pristine: {
      asar: pin("asar"),
      worker: pin("worker"),
      executable: pin("executable"),
      plist: pin("plist"),
      seal: pin("seal"),
    },
  };
  return { build: verified, asarHeaderSha256 };
}

export function decodeBaseline(bytes: Buffer, expected: string) {
  if (!digest(expected) || sha256(bytes) !== expected)
    throw new Refusal("baseline-pin-mismatch", "baseline");
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Refusal("invalid-baseline", "baseline");
  }
  const { inventorySha256, entries } = record(value);
  if (
    !digest(inventorySha256) ||
    !Array.isArray(entries) ||
    sha256(JSON.stringify(entries)) !== inventorySha256
  ) {
    throw new Refusal("invalid-baseline", "baseline");
  }
  return { ...decodeVerified(value, "baseline"), inventorySha256 };
}

export async function selectSpecimen(
  fixtures: string,
  runId: string,
  libraries: readonly string[],
  approved: ReturnType<typeof decodeBaseline>,
) {
  if (!/^run-(?!000$)[0-9]{3}$/.test(runId)) throw new Refusal("invalid-run-id", "trial");
  const root = await fixtureRoot(fixtures, libraries);
  const master = await fixtureLayout(join(root, masterName), "pristine");
  const trial = await fixtureLayout(join(root, runId), "trial");
  const identities = new Set<string>();
  const pristineInventory = await inventory(master, "pristine", identities);
  const trialInventory = await inventory(trial, "trial", identities);
  if (pristineInventory.inventorySha256 !== approved.inventorySha256)
    throw new Refusal("inventory-mismatch", "pristine");
  if (trialInventory.inventorySha256 !== approved.inventorySha256)
    throw new Refusal("inventory-mismatch", "trial");
  await pristineInventory.verify();
  await trialInventory.verify();
  await fixtureLayout(join(root, masterName), "pristine");
  await fixtureLayout(join(root, runId), "trial");
  return {
    ...approved,
    pristine: {
      gameRoot: relative(root, master.gameRoot),
      manifestPath: relative(root, master.manifestPath),
    },
    trial: {
      gameRoot: relative(root, trial.gameRoot),
      manifestPath: relative(root, trial.manifestPath),
      profileDir: relative(root, trial.profileDir),
      savesDir: relative(root, join(trial.profileDir, "saves")),
    },
  };
}
