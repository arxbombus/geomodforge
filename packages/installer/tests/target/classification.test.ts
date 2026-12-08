import { macBuild, macHeader, pristineRole, releaseRoleOrder } from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { targetClass } from "../../src/model/observation.js";
import type { recordObservation } from "../../src/model/records.js";
import { classify } from "../../src/target/classify.js";

const original = new Map(
  releaseRoleOrder.map((role) => [role, { ...macBuild.pristine[role], mode: 0o644 }]),
);
const installed = new Map(
  releaseRoleOrder.map((role) => [role, { sizeBytes: 123, sha256: "1".repeat(64), mode: 0o644 }]),
);
const header = "2".repeat(64);
const none: recordObservation = {
  prepared: false,
  committed: false,
  restoring: false,
  recovered: false,
  members: [],
};
const committed: recordObservation = {
  ...none,
  prepared: true,
  committed: true,
  headerJsonSha256: header,
  members: releaseRoleOrder.map((role) => ({
    role,
    targetPath: "",
    stagePath: "",
    backupPath: "",
    old: { ...macBuild.pristine[role], mode: 0o644 },
    new: { sizeBytes: 123, sha256: "1".repeat(64), mode: 0o644 },
  })),
};

test("classifies the five-role footprint with no image or backup input", () => {
  expect(classify(original, macHeader, true, false, none)).toBe(targetClass.pristine);
  expect(classify(original, macHeader, true, false, committed)).toBe(targetClass.overwritten);
  expect(classify(installed, header, true, false, committed)).toBe(targetClass.installed);
  expect(classify(installed, header, true, true, committed)).toBe(targetClass.marker);
  expect(classify(installed, header, false, true, none)).toBe(targetClass.marker);
  expect(classify(installed, header, false, false, committed)).toBe(targetClass.unknown);
  expect(classify(installed, macHeader, true, false, committed)).toBe(targetClass.unknown);
  const mixed = new Map(installed);
  mixed.delete(pristineRole.worker);
  expect(classify(mixed, header, true, false, committed)).toBe(targetClass.unknown);
});
