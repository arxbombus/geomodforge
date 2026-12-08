export const inventoryField = {
  inventory: "inventory",
  snapshot: "snapshot",
  candidates: "candidates",
  scripts: "scripts",
  assets: "assets",
  conflicts: "conflicts",
  mode: "mode",
  order: "order",
  mods: "mods",
  source: "source",
} as const;

export const inventoryOrigin = { local: "local", workshop: "workshop" } as const;

export const inventoryStatus = { active: "active" } as const;

export const inventoryMode = {
  normal: "normal",
  disabled: "disabled",
  recovery: "recovery",
} as const;

export type manifest = {
  id: string;
  version: string;
  contentApi: number;
  script?: string;
  locales?: Record<string, string>;
  data?: Record<string, string>;
};
export type nativeScript = {
  modId: string;
  version: string;
  file: string;
  source: string;
  data: Record<string, string>;
};
export type inventoryRecord = {
  id: string;
  version: string;
  reserved: boolean;
  ordinary: nativeScript | undefined;
  joined:
    | {
        root: string;
        rowKey: string;
        manifest: manifest;
        fingerprint: unknown;
        script: nativeScript;
      }
    | undefined;
};

export function ordinaryRecords(records: readonly inventoryRecord[]) {
  return Object.freeze(records.flatMap(({ ordinary }) => (ordinary ? [ordinary] : [])));
}
