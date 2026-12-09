import { frameworkConsent } from "@geomodforge/contracts";
import { type launchRow, type scope, scopeKey } from "../../shared/launch-record.js";

const temporarySuffix = ".tmp";

export function rendererConsent(
  initial: readonly string[],
  save: (keys: readonly string[]) => void,
) {
  const approvals = new Set(initial);
  return {
    approved(scope: scope) {
      return approvals.has(scopeKey(scope));
    },
    update(scope: scope, approved: boolean) {
      const key = scopeKey(scope);
      const next = new Set(approvals);
      if (approved) next.add(key);
      else next.delete(key);
      save([...next]);
      approvals.clear();
      for (const item of next) approvals.add(item);
    },
  };
}

type confirmation = {
  type: "warning";
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
};

export function nativeConsent(
  profile: string,
  host: {
    join(...parts: string[]): string;
    readText(path: string): string;
    writeText(path: string, text: string): void;
    rename(from: string, to: string): void;
    show(options: confirmation): Promise<{ response: number }>;
  },
) {
  const path = host.join(profile, frameworkConsent.store);
  let keys: unknown;
  try {
    keys = JSON.parse(host.readText(path));
  } catch {
    keys = [];
  }
  const consent = rendererConsent(
    Array.isArray(keys) && keys.every((key) => typeof key === "string") ? keys : [],
    (next) => {
      const temporary = `${path}${temporarySuffix}`;
      host.writeText(temporary, JSON.stringify(next));
      host.rename(temporary, path);
    },
  );
  const messages = {
    approve:
      "Allow this Geo ModForge page after restart? Mod code can affect cheats and achievements from the first day of a campaign.",
    withdraw: "Withdraw this Geo ModForge page now and remove its approval after restart?",
    pair: "Pair this local Geo ModForge page for UI updates?",
  };
  return {
    ...consent,
    async confirm(operation: keyof typeof messages, { public: row }: launchRow) {
      return (
        (
          await host.show({
            type: "warning",
            message: messages[operation],
            detail: `${row.id} ${row.version}`,
            buttons: [frameworkConsent.cancel, frameworkConsent.confirm],
            defaultId: 0,
            cancelId: 0,
          })
        ).response === 1
      );
    },
  };
}
