import { macBuild, macHeader } from "@geomodforge/contracts";
import { bootstrapSelectors } from "./bootstrap-selectors.js";
import { treasurySelectors } from "./treasury-selectors.js";
import { macWorkerLedger } from "./worker-ledger.js";

export const macTarget = {
  build: macBuild,
  header: macHeader,
  boot: bootstrapSelectors,
  treasury: treasurySelectors,
  workerLedger: macWorkerLedger,
};
