import type { bindingGroup, bindingHook, diagnostic } from "@geomodforge/contracts";
import {
  bindingCode as bindingFailure,
  type bindingGroupTag,
  bindingOperation,
  bindingSide,
  capabilityId,
  diagnosticSeverity,
  diagnosticStage,
  evidenceKind,
} from "@geomodforge/contracts";
import type { bindingCode, observation, selector } from "../targets/target.js";
import { matchAnchor } from "./match-anchors.js";

function writesConflict(a: bindingHook, b: bindingHook) {
  if (
    a.source.path !== b.source.path ||
    a.operation === bindingOperation.verify ||
    b.operation === bindingOperation.verify
  )
    return false;
  const point = (hook: Extract<bindingHook, { operation: typeof bindingOperation.insert }>) =>
    hook.side === bindingSide.before ? hook.startByte : hook.endByte;
  if (a.operation === bindingOperation.insert && b.operation === bindingOperation.insert)
    return point(a) === point(b);
  if (a.operation === bindingOperation.insert)
    return point(a) > b.startByte && point(a) < b.endByte;
  if (b.operation === bindingOperation.insert)
    return point(b) > a.startByte && point(b) < a.endByte;
  return a.startByte < b.endByte && b.startByte < a.endByte;
}

export function resolveMappings(
  group: typeof bindingGroupTag.boot | typeof capabilityId.treasury,
  selectors: readonly selector[],
  observations: observation,
  protectedHooks: readonly bindingHook[] = [],
) {
  const hooks: bindingHook[] = [];
  const symbolSlots: Partial<Record<selector["realm"], Partial<Record<selector["id"], string>>>> =
    {};
  const findings: diagnostic<bindingCode>[] = [];
  const ids = new Set<selector["id"]>();
  for (const rule of [...selectors].sort((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)))) {
    const { id, source, realm, symbol } = rule;
    const bytes = observations.members.get(source.path) ?? Buffer.alloc(0);
    const guard = Buffer.from(rule.literal, "utf8");
    const { startByte, actual } = matchAnchor(bytes, guard);
    const endByte = startByte + guard.length;
    const finding = (code: bindingCode, expected: string | number, observed: string | number) => {
      findings.push({
        code,
        severity: diagnosticSeverity.error,
        stage: diagnosticStage.build,
        message: `Inspect ${group} selector ${id} in ${source.path}`,
        evidence: [
          {
            kind: evidenceKind.comparison,
            subject: `${group}/${source.path}/${id}`,
            expected,
            observed,
          },
        ],
      });
    };
    if (actual !== 1 || !guard.length || startByte < 0 || endByte > bytes.length) {
      finding(
        actual > 1 ? bindingFailure.anchorAmbiguous : bindingFailure.anchorMissing,
        1,
        actual,
      );
      continue;
    }
    if (
      rule.context &&
      !bytes.subarray(Math.max(0, startByte - 512), startByte).includes(rule.context)
    ) {
      finding(bindingFailure.scopeMismatch, rule.context, "missing preceding context");
      continue;
    }
    if (ids.has(id)) {
      finding(bindingFailure.duplicateSlot, "unique ID and realm slot", id);
      continue;
    }
    const base = {
      id,
      slot: id,
      source,
      startByte,
      endByte,
      expectedBytes: guard.toString("base64"),
    };
    const hook: bindingHook =
      rule.operation === bindingOperation.insert
        ? { ...base, operation: rule.operation, side: rule.side }
        : { ...base, operation: rule.operation };
    const conflict = [...protectedHooks, ...hooks].find((other) => writesConflict(hook, other));
    if (conflict) {
      finding(bindingFailure.writeConflict, "independent writes", conflict.id);
      continue;
    }
    ids.add(id);
    hooks.push(hook);
    if (symbol) {
      symbolSlots[realm] ??= {};
      symbolSlots[realm][id] = symbol;
    }
  }
  const resolved: bindingGroup = {
    hooks,
    symbolSlots,
    unpackedEvidence: group === capabilityId.treasury ? observations.helpers : [],
  };
  if (group === capabilityId.treasury) findings.push(...observations.helperFindings);
  return { resolved, findings };
}
