import {
  installerDiagnostic,
  installerTargetClass,
  qualificationRefusal,
  resultKind,
} from "@geomodforge/contracts";
import { expect, test, vi } from "vitest";

test("qualification preflight reports a failed verifier with matching fingerprints as unreadable", async () => {
  const toolFailure = {
    code: installerDiagnostic.inspection,
    message: "codesign verify Geoplanetical.app (2): verifier crashed",
    evidence: [{ kind: "file", path: "Geoplanetical.app" }],
  };
  vi.resetModules();
  vi.doMock("@geomodforge/installer", () => ({
    status: async () => ({
      kind: resultKind.ok,
      value: { classification: installerTargetClass.unknown },
      diagnostics: [toolFailure, { code: installerDiagnostic.fingerprint, evidence: [] }],
    }),
  }));
  const argv = process.argv;
  const errors: string[] = [];
  const error = vi.spyOn(console, "error").mockImplementation((line: string) => {
    errors.push(line);
  });
  process.argv = [
    ...argv.slice(0, 2),
    "--mac-baseline",
    "--game-root",
    "game",
    "--manifest-path",
    "m",
  ];
  try {
    await import("./check-preflight.ts");
    expect(process.exitCode).toBe(1);
    expect(errors[0]).toBe(qualificationRefusal.unreadable);
    expect(JSON.parse(errors[1] ?? "")).toContainEqual(toolFailure);
  } finally {
    process.argv = argv;
    process.exitCode = undefined;
    error.mockRestore();
    vi.doUnmock("@geomodforge/installer");
  }
});
