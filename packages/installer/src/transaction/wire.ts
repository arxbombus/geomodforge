type fingerprint = { sizeBytes: number; sha256: string; mode?: number };
type wireMember = {
  role: string;
  targetPath: string;
  stagePath: string;
  backupPath: string;
  old: fingerprint;
  new: fingerprint;
};

type journal = {
  schemaVersion: number;
  transactionId: string;
  gameRoot: { path: string; dev: string; ino: string };
  state: string;
  adapter: { id: string; version: number };
  gameVersion: string;
  steamBuildId: string;
  runtimeVersion: string;
  headerJsonSha256: string;
  targets: readonly wireMember[];
};

export function journalBytes({
  schemaVersion,
  transactionId,
  gameRoot: { path, dev, ino },
  state,
  adapter: { id, version },
  gameVersion,
  steamBuildId,
  runtimeVersion,
  headerJsonSha256,
  targets,
}: journal) {
  const fingerprint = ({ sizeBytes, sha256, mode }: fingerprint) => ({ sizeBytes, sha256, mode });
  return Buffer.from(
    JSON.stringify({
      schemaVersion,
      transactionId,
      gameRoot: { path, dev, ino },
      state,
      adapter: { id, version },
      gameVersion,
      steamBuildId,
      runtimeVersion,
      headerJsonSha256,
      targets: targets.map(({ role, targetPath, stagePath, backupPath, old, new: next }) => ({
        role,
        targetPath,
        stagePath,
        backupPath,
        old: fingerprint(old),
        new: fingerprint(next),
      })),
    }),
  );
}

export function receiptBytes(
  schemaVersion: number,
  state: string,
  transactionId: string,
  journalSha256: string,
) {
  return Buffer.from(JSON.stringify({ schemaVersion, state, transactionId, journalSha256 }));
}
