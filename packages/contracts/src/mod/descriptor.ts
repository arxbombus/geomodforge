import type { result } from "../diagnostics/result.js";
import { readRecord } from "../read-record.js";
import { findRendererRole, type rendererRole } from "./renderer-role.js";

export const compiledFormatVersion = 1;
export type compiledDescriptor = {
  formatVersion: typeof compiledFormatVersion;
  sdkRange: string;
  runtimeRange: string;
  requiredCapabilities: readonly string[];
  optionalCapabilities: readonly string[];
  roles: readonly rendererRole[];
};
export type modFormatCode =
  | "mod-format/invalid-descriptor"
  | "mod-format/invalid-capabilities"
  | "mod-format/invalid-roles";

function refuse(code: modFormatCode, message: string): result<never, modFormatCode> {
  return { kind: "refused", diagnostic: { code, message, severity: "error", stage: "inspect" } };
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === "string");
}

const descriptorFields = [
  "formatVersion",
  "sdkRange",
  "runtimeRange",
  "requiredCapabilities",
  "optionalCapabilities",
  "roles",
];

export function decodeCompiledDescriptor(
  input: unknown,
): result<compiledDescriptor, modFormatCode> {
  const record = readRecord(input);
  if (
    !record ||
    Object.keys(record).length !== descriptorFields.length ||
    !descriptorFields.every((field) => Object.hasOwn(record, field)) ||
    record.formatVersion !== compiledFormatVersion ||
    typeof record.sdkRange !== "string" ||
    typeof record.runtimeRange !== "string"
  ) {
    return refuse("mod-format/invalid-descriptor", "Invalid compiled descriptor fields");
  }
  const { sdkRange, runtimeRange, requiredCapabilities, optionalCapabilities } = record;
  if (
    !strings(requiredCapabilities) ||
    !strings(optionalCapabilities) ||
    new Set([...requiredCapabilities, ...optionalCapabilities]).size !==
      requiredCapabilities.length + optionalCapabilities.length
  ) {
    return refuse("mod-format/invalid-capabilities", "Expected unique, disjoint capability lists");
  }
  if (!Array.isArray(record.roles))
    return refuse("mod-format/invalid-roles", "Expected renderer roles");
  const roles: rendererRole[] = [];
  const seen = new Set<string>();
  for (const item of record.roles) {
    const role = readRecord(item);
    if (
      !role ||
      Object.keys(role).length !== 2 ||
      !Object.hasOwn(role, "role") ||
      !Object.hasOwn(role, "path")
    ) {
      return refuse("mod-format/invalid-roles", "Invalid renderer role");
    }
    const pair = findRendererRole(role.role, role.path);
    if (!pair) return refuse("mod-format/invalid-roles", "Invalid renderer role path");
    if (seen.has(pair.role)) return refuse("mod-format/invalid-roles", "Duplicate renderer role");
    seen.add(pair.role);
    roles.push(pair);
  }
  if (!seen.has("renderer-entry"))
    return refuse("mod-format/invalid-roles", "Missing renderer entry");
  return {
    kind: "ok",
    value: {
      formatVersion: compiledFormatVersion,
      sdkRange,
      runtimeRange,
      requiredCapabilities: [...requiredCapabilities],
      optionalCapabilities: [...optionalCapabilities],
      roles,
    },
    diagnostics: [],
  };
}
