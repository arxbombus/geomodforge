import { diagnosticSeverity, diagnosticStage } from "../diagnostics/diagnostic.js";
import type { result } from "../diagnostics/result.js";
import { resultKind } from "../diagnostics/result.js";
import { readRecord } from "../read-record.js";
import { findRendererRole, type rendererRole, rendererRoleRows } from "./renderer-role.js";

export const compiledFormatVersion = 1;
export type compiledDescriptor = {
  formatVersion: typeof compiledFormatVersion;
  sdkRange: string;
  runtimeRange: string;
  requiredCapabilities: readonly string[];
  optionalCapabilities: readonly string[];
  roles: readonly rendererRole[];
};
export type modFormatCode = (typeof modFormat)[keyof typeof modFormat];

function refuse(code: modFormatCode, message: string): result<never, modFormatCode> {
  return {
    kind: resultKind.refused,
    diagnostic: {
      code,
      message,
      severity: diagnosticSeverity.error,
      stage: diagnosticStage.inspect,
    },
  };
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && Array.from(value).every((item) => typeof item === "string");
}

const descriptorField = {
  formatVersion: "formatVersion",
  sdkRange: "sdkRange",
  runtimeRange: "runtimeRange",
  requiredCapabilities: "requiredCapabilities",
  optionalCapabilities: "optionalCapabilities",
  roles: "roles",
} as const;
const descriptorFields = Object.values(descriptorField);
const roleField = { role: "role", path: "path" } as const;

export function decodeCompiledDescriptor(
  input: unknown,
): result<compiledDescriptor, modFormatCode> {
  const record = readRecord(input);
  if (
    !record ||
    Object.keys(record).length !== descriptorFields.length ||
    !descriptorFields.every((field) => Object.hasOwn(record, field)) ||
    record[descriptorField.formatVersion] !== compiledFormatVersion
  ) {
    return refuse(modFormat.invalidDescriptor, "Invalid compiled descriptor fields");
  }
  const {
    [descriptorField.sdkRange]: sdkRange,
    [descriptorField.runtimeRange]: runtimeRange,
    [descriptorField.requiredCapabilities]: requiredCapabilities,
    [descriptorField.optionalCapabilities]: optionalCapabilities,
    [descriptorField.roles]: declaredRoles,
  } = record;
  if (typeof sdkRange !== "string" || typeof runtimeRange !== "string")
    return refuse(modFormat.invalidDescriptor, "Invalid compiled descriptor fields");
  if (
    !strings(requiredCapabilities) ||
    !strings(optionalCapabilities) ||
    new Set([...requiredCapabilities, ...optionalCapabilities]).size !==
      requiredCapabilities.length + optionalCapabilities.length
  ) {
    return refuse(modFormat.invalidCapabilities, "Expected unique, disjoint capability lists");
  }
  if (!Array.isArray(declaredRoles))
    return refuse(modFormat.invalidRoles, "Expected renderer roles");
  const roles: rendererRole[] = [];
  const seen = new Set<string>();
  for (const item of declaredRoles) {
    const role = readRecord(item);
    if (
      !role ||
      Object.keys(role).length !== 2 ||
      !Object.hasOwn(role, roleField.role) ||
      !Object.hasOwn(role, roleField.path)
    ) {
      return refuse(modFormat.invalidRoles, "Invalid renderer role");
    }
    const pair = findRendererRole(role[roleField.role], role[roleField.path]);
    if (!pair) return refuse(modFormat.invalidRoles, "Invalid renderer role path");
    if (seen.has(pair.role)) return refuse(modFormat.invalidRoles, "Duplicate renderer role");
    seen.add(pair.role);
    roles.push(pair);
  }
  if (!seen.has(rendererRoleRows.script.role))
    return refuse(modFormat.invalidRoles, "Missing renderer entry");
  return {
    kind: resultKind.ok,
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

export const modFormat = {
  invalidDescriptor: "mod-format/invalid-descriptor",
  invalidCapabilities: "mod-format/invalid-capabilities",
  invalidRoles: "mod-format/invalid-roles",
} as const;
