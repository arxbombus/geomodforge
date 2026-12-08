import type { pristineRole } from "@geomodforge/contracts";
import type { observedRole } from "./observation.js";

export type journalMember = {
  role: pristineRole;
  targetPath: string;
  stagePath: string;
  backupPath: string;
  old: observedRole;
  new: observedRole;
};

export type journalScope = {
  gameRoot: { path: string; dev: string; ino: string };
  bundleName: string;
};

export type recordObservation = {
  prepared: boolean;
  committed: boolean;
  restoring: boolean;
  recovered: boolean;
  headerJsonSha256?: string;
  members: readonly journalMember[];
};
