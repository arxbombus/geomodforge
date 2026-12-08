import type { bindingReport, diagnostic } from "@geomodforge/contracts";
import { availabilityKind } from "@geomodforge/contracts";
import type { bindingCode } from "../targets/target.js";

export function availability(
  findings: readonly diagnostic<bindingCode>[],
): bindingReport["bootstrap"] {
  const [primary, ...related] = findings;
  return primary
    ? { kind: availabilityKind.unavailable, diagnostic: { ...primary, related } }
    : { kind: availabilityKind.available };
}
