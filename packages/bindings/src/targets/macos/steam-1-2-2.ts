import { macBuild, macHeader, macMember } from "@geomodforge/contracts";
import { bootstrapSelectors } from "./bootstrap-selectors.js";
import { treasurySelectors } from "./treasury-selectors.js";
import { macWorkerLedger } from "./worker-ledger.js";

export { macRolePaths } from "@geomodforge/contracts";

export const helperMembers = [
  macMember.modScripts,
  macMember.nodeWorker,
  macMember.processManager,
  macMember.process,
] as const;

export const macTarget = {
  build: macBuild,
  header: macHeader,
  boot: bootstrapSelectors,
  treasury: treasurySelectors,
  workerLedger: macWorkerLedger,
};
