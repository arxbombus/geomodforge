import type { diagnostic, diagnosticCode } from "./diagnostic.js";

export type result<T, C extends diagnosticCode = diagnosticCode> =
  | { kind: typeof resultKind.ok; value: T; diagnostics: readonly diagnostic<C>[] }
  | {
      kind: typeof resultKind.refused | typeof resultKind.failed | typeof resultKind.cancelled;
      diagnostic: diagnostic<C>;
    };

export const resultKind = {
  ok: "ok",
  refused: "refused",
  failed: "failed",
  cancelled: "cancelled",
} as const;
