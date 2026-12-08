import type { bindingGroup, bindingHook, diagnostic } from "@geoplanetical-modkit/contracts";
import type { bindingCode, observation, selector } from "../targets/target.js";
import { matchAnchor } from "./match-anchors.js";

function writesConflict(a: bindingHook, b: bindingHook) {
  if (a.source.path !== b.source.path || a.operation === "verify" || b.operation === "verify")
    return false;
  const point = (hook: Extract<bindingHook, { operation: "insert" }>) =>
    hook.side === "before" ? hook.startByte : hook.endByte;
  if (a.operation === "insert" && b.operation === "insert") return point(a) === point(b);
  if (a.operation === "insert") return point(a) > b.startByte && point(a) < b.endByte;
  if (b.operation === "insert") return point(b) > a.startByte && point(b) < a.endByte;
  return a.startByte < b.endByte && b.startByte < a.endByte;
}

export function resolveMappings(
  group: "boot" | "treasury",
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
        severity: "error",
        stage: "build",
        message: `Inspect ${group} selector ${id} in ${source.path}`,
        evidence: [
          { kind: "comparison", subject: `${group}/${source.path}/${id}`, expected, observed },
        ],
      });
    };
    if (actual !== 1 || !guard.length || startByte < 0 || endByte > bytes.length) {
      finding(actual > 1 ? "binding/anchor-ambiguous" : "binding/anchor-missing", 1, actual);
      continue;
    }
    if (
      rule.context &&
      !bytes.subarray(Math.max(0, startByte - 512), startByte).includes(rule.context)
    ) {
      finding("binding/scope-mismatch", rule.context, "missing preceding context");
      continue;
    }
    if (ids.has(id)) {
      finding("binding/duplicate-slot", "unique ID and realm slot", id);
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
      rule.operation === "insert"
        ? { ...base, operation: rule.operation, side: rule.side }
        : { ...base, operation: rule.operation };
    const conflict = [...protectedHooks, ...hooks].find((other) => writesConflict(hook, other));
    if (conflict) {
      finding("binding/write-conflict", "independent writes", conflict.id);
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
    unpackedEvidence: group === "treasury" ? observations.helpers : [],
  };
  if (group === "treasury") findings.push(...observations.helperFindings);
  return { resolved, findings };
}
