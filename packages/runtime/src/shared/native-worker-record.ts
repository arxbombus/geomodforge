export const nativeWorkerField = {
  id: "id",
  version: "version",
  failed: "failed",
  phase: "phase",
  modId: "modId",
  data: "data",
} as const;

export type nativeWorkerRecord = {
  [nativeWorkerField.id]: string;
  [nativeWorkerField.version]: string;
  [nativeWorkerField.failed]: unknown;
  [nativeWorkerField.phase]: unknown;
};

export const workerPhase = { command: "command" } as const;
export type nativeWorkerScript = {
  [nativeWorkerField.modId]: string;
  [nativeWorkerField.version]: string;
  [nativeWorkerField.data]: Record<string, string>;
};
