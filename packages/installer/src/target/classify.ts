import { installerCommand, macBuild, macHeader, type pristineRole } from "@geomodforge/contracts";
import { type observedRole, targetClass } from "../model/observation.js";
import type { recordObservation } from "../model/records.js";

export function matches(actual: observedRole | undefined, expected: observedRole) {
  return (
    actual?.sizeBytes === expected.sizeBytes &&
    actual.sha256 === expected.sha256 &&
    actual.mode === expected.mode
  );
}

export function classify(
  roles: ReadonlyMap<pristineRole, observedRole>,
  header: string,
  signatureValid: boolean,
  marker: boolean,
  record: recordObservation,
) {
  if (marker) return targetClass.marker;
  const pinned = Object.entries(macBuild.pristine).every(([role, expected]) => {
    const actual = roles.get(role as pristineRole);
    return actual?.sizeBytes === expected.sizeBytes && actual.sha256 === expected.sha256;
  });
  if (pinned && header === macHeader && signatureValid) {
    if (record.committed) return targetClass.overwritten;
    if (
      !record.prepared ||
      record.members.every(({ role, old }) => matches(roles.get(role), old))
    ) {
      return targetClass.pristine;
    }
  }
  if (
    record.committed &&
    signatureValid &&
    header === record.headerJsonSha256 &&
    record.members.every(({ role, new: next }) => matches(roles.get(role), next))
  ) {
    return targetClass.installed;
  }
  return targetClass.unknown;
}

export const mutation = installerCommand;
export type mutation = typeof mutation.install | typeof mutation.restore;

export function eligible(
  operation: mutation,
  classification: (typeof targetClass)[keyof typeof targetClass],
  record: recordObservation,
  roles: ReadonlyMap<pristineRole, observedRole>,
  validBackups: boolean,
) {
  if (
    classification === targetClass.overwritten ||
    (record.restoring && operation === mutation.install)
  ) {
    return false;
  }
  if (!record.prepared)
    return operation === mutation.install && classification === targetClass.pristine;
  if (
    !validBackups ||
    !record.members.length ||
    !record.members.every(
      ({ role, old, new: next }) => matches(roles.get(role), old) || matches(roles.get(role), next),
    )
  )
    return false;
  if (record.committed) {
    return (
      operation === mutation.restore &&
      (classification === targetClass.installed ||
        (classification === targetClass.marker &&
          record.members.every(({ role, new: next }) => matches(roles.get(role), next))))
    );
  }
  return operation === mutation.restore || classification !== targetClass.marker;
}
