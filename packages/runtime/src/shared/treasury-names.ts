declare const runtimeTreasuryNames: { read: string; credit: string };

export function treasuryName(operation: "read" | "credit") {
  return runtimeTreasuryNames[operation];
}

export const treasuryCommandCode = {
  completed: "mod.command",
  unknown: "mod.commandUnknown",
  modFailed: "mod.failed",
  commandFailed: "mod.commandFailed",
  refused: "geomodforge.treasuryRefused",
} as const;
