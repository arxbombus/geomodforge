import { withInstallTarget } from "../../../src/transaction/install-transaction.ts";
import { prepareInstallTransaction } from "../../../src/transaction/rollback-journal.ts";

process.once("message", async ({ paths, profile, lockDirectory }) => {
  const outcome = await withInstallTarget(
    paths,
    async (target) => {
      const result = await prepareInstallTransaction(target);
      if ("journalPath" in result && !("status" in result)) {
        process.send?.(result);
        await new Promise<void>(() => setInterval(() => {}, 1000));
      }
      return result;
    },
    { profile, lockDirectory, gameState: async () => undefined },
  );
  process.send?.(outcome);
  process.disconnect?.();
});
