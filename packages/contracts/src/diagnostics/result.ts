import type { diagnostic, diagnosticCode } from "./diagnostic.js";

export type result<T, C extends diagnosticCode = diagnosticCode> =
  | { kind: "ok"; value: T; diagnostics: readonly diagnostic<C>[] }
  | { kind: "refused" | "failed" | "cancelled"; diagnostic: diagnostic<C> };
