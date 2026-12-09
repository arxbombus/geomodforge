import {
  durableRecord,
  isBackupComponent,
  macBuild,
  matchesCommittedReceipt,
  matchesPreparedJournal,
  readRecord,
  transactionArtifacts,
} from "@geomodforge/contracts";

type recordHost = {
  names(path: string): string[];
  join(...parts: string[]): string;
  read(path: string): Uint8Array;
  digest(bytes: Uint8Array): string;
  scope(path: string): { path: string; dev: string; ino: string };
};

export function committedJournal(
  root: string,
  runtimeVersion: string,
  host: recordHost,
): string | undefined {
  try {
    const scope = host.scope(root);
    if (scope.path !== root) return;
    let result: string | undefined;
    let prepared = false;
    for (const name of host.names(root)) {
      if (!name.startsWith(durableRecord.prefix) || isBackupComponent(name)) continue;
      const dir = host.join(root, name);
      const { active, committed, conflict, restoring } = transactionArtifacts(host.names(dir));
      if (conflict) return;
      if (!active) continue;
      if (prepared) return;
      prepared = true;
      const bytes = host.read(host.join(dir, durableRecord.journal));
      const journal = parse(bytes);
      if (
        !journal ||
        !matchesPreparedJournal(journal, name, scope, macBuild) ||
        journal.runtimeVersion !== runtimeVersion ||
        restoring ||
        !committed
      )
        return;
      const receipt = parse(host.read(host.join(dir, durableRecord.receipt)));
      const digest = host.digest(bytes);
      if (!receipt || !matchesCommittedReceipt(receipt, name, digest)) return;
      result = digest;
    }
    return result;
  } catch {
    return undefined;
  }
}

function parse(bytes: Uint8Array) {
  return readRecord(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}
