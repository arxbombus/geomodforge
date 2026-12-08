import { evidenceKind, installerDiagnostic } from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { mutationDiagnostic } from "../../src/operations/mutate.js";

test("preserves the primary error and each related cleanup failure in order", () => {
  const primary = Object.assign(new Error("write denied"), { code: "EIO", path: "/role" });
  const errors = new SuppressedError(
    new Error("remove failed"),
    new SuppressedError(new Error("close failed"), primary),
  );
  expect(mutationDiagnostic(errors, "/bundle", "install", false)).toMatchObject({
    code: installerDiagnostic.mutation,
    message: "write denied",
    evidence: [
      { kind: evidenceKind.file, path: "/role" },
      { kind: evidenceKind.comparison, observed: "EIO" },
      { kind: evidenceKind.operation, name: "install" },
    ],
    related: [
      { code: installerDiagnostic.cleanup, message: "close failed" },
      { code: installerDiagnostic.cleanup, message: "remove failed" },
    ],
  });
});

test("distinguishes missing inputs from disappearance after binding", () => {
  const error = Object.assign(new Error("file lost"), { code: "ENOENT" });
  expect(mutationDiagnostic(error, "/role", "restore", true).code).toBe(
    installerDiagnostic.missing,
  );
  expect(mutationDiagnostic(error, "/role", "restore", false).code).toBe(
    installerDiagnostic.changed,
  );
});
