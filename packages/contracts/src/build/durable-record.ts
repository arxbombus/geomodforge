import { readRecord } from "../read-record.js";
import { transactionPrefix } from "./installer.js";
import { isStableRuntimeVersion } from "./release-image.js";

export const durableRecord = {
  prefix: transactionPrefix,
  journal: "journal.json",
  archive: "recovered-journal.json",
  restoring: "restoring-receipt.json",
  receipt: "receipt.json",
  adapter: { id: "geoplanetical-darwin-arm64", version: 1 },
  schemaVersion: 1,
  prepared: "prepared",
  committed: "committed",
} as const;

export function transactionArtifacts(names: readonly string[]) {
  const active = names.includes(durableRecord.journal);
  const archived = names.includes(durableRecord.archive);
  const committed = names.includes(durableRecord.receipt);
  const restoring = names.includes(durableRecord.restoring);
  const conflict =
    (active && archived) ||
    (committed && (!active || restoring)) ||
    (restoring && !active && !archived);
  return { active, archived, committed, restoring, conflict };
}

export function matchesPreparedJournal(
  journal: Record<string, unknown>,
  transactionId: string,
  scope: { path: string; dev: string; ino: string },
  build: { gameVersion: string; store: { buildId: string } },
) {
  const root = readRecord(journal.gameRoot);
  const adapter = readRecord(journal.adapter);
  return (
    journal.schemaVersion === durableRecord.schemaVersion &&
    journal.state === durableRecord.prepared &&
    journal.transactionId === transactionId &&
    root?.path === scope.path &&
    root.dev === scope.dev &&
    root.ino === scope.ino &&
    adapter?.id === durableRecord.adapter.id &&
    adapter.version === durableRecord.adapter.version &&
    journal.gameVersion === build.gameVersion &&
    journal.steamBuildId === build.store.buildId &&
    isStableRuntimeVersion(journal.runtimeVersion)
  );
}

export function matchesCommittedReceipt(
  receipt: Record<string, unknown>,
  transactionId: string,
  journalSha256: string,
) {
  return (
    receipt.schemaVersion === durableRecord.schemaVersion &&
    receipt.state === durableRecord.committed &&
    receipt.transactionId === transactionId &&
    receipt.journalSha256 === journalSha256
  );
}
