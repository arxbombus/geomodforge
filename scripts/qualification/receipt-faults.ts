import { chmod, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  durableRecord,
  isBackupComponent,
  matchesCommittedReceipt,
  readRecord,
} from "@geomodforge/contracts";
import { sha256 } from "./inventory.ts";
import { fixedPath } from "./paths.ts";

export const startupCase = {
  committed: "committed-receipt",
  prepared: "prepared-only",
  mismatch: "journal-digest-mismatch",
} as const;
export type startupCase = (typeof startupCase)[keyof typeof startupCase];

export async function withReceiptFault(
  bundle: string,
  scenario: startupCase,
  observe: (journalSha256: string) => Promise<void>,
) {
  const root = dirname(bundle);
  await fixedPath(root, "trial", true);
  const candidates = (await readdir(root)).filter(
    (name) => name.startsWith(durableRecord.prefix) && !isBackupComponent(name),
  );
  const [name] = candidates;
  if (candidates.length !== 1 || !name) throw new Error("Expected one disposable transaction.");

  const directory = join(root, name);
  const journalPath = join(directory, durableRecord.journal);
  const receiptPath = join(directory, durableRecord.receipt);
  await fixedPath(journalPath, "trial", false);
  await fixedPath(receiptPath, "trial", false);
  const journalSha256 = sha256(await readFile(journalPath));
  const bytes = await readFile(receiptPath);
  const receipt = readRecord(JSON.parse(bytes.toString("utf8")));
  const mode = (await stat(receiptPath)).mode & 0o7777;
  if (!receipt || !matchesCommittedReceipt(receipt, name, journalSha256))
    throw new Error("Expected a matching committed receipt on the disposable specimen.");

  if (scenario === startupCase.committed) {
    await observe(journalSha256);
    return;
  }

  try {
    if (scenario === startupCase.prepared) {
      await unlink(receiptPath);
    } else {
      const otherDigest = (journalSha256.startsWith("0") ? "1" : "0") + journalSha256.slice(1);
      await writeFile(receiptPath, JSON.stringify({ ...receipt, journalSha256: otherDigest }));
    }
    await observe(journalSha256);
  } finally {
    await writeFile(receiptPath, bytes, { mode });
    await chmod(receiptPath, mode);
  }
}
