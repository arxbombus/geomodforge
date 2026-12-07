import { expect, test, vi } from "vitest";
import { inspectGameState } from "../../../src/platform/windows/game-state.ts";

const executable = "C:\\Fixture\\Geoplanetical.exe";

test.each([
  ["", undefined],
  ["INFO: Keine Aufgaben entsprechen den angegebenen Kriterien.\r\n", undefined],
  ['"geoPLANETICAL.exe","42","Console","1","3,500 K"\r\n', "game-running"],
  ['"another.exe","42","Console","1","3,500 K"\r\n', "game-state-unknown"],
  ['"Geoplanetical.exe",invalid', "game-state-unknown"],
])("classifies tasklist output %j", async (stdout, reason) => {
  const run = vi.fn().mockResolvedValue({ stdout, stderr: "" });
  const result = await inspectGameState(executable, run);
  expect(result?.reason).toBe(reason);
  expect(run).toHaveBeenCalledWith(
    expect.stringMatching(/\\System32\\tasklist\.exe$/),
    ["/FI", "IMAGENAME eq Geoplanetical.exe", "/FO", "CSV", "/NH"],
    { timeout: 5_000, maxBuffer: 1024 * 1024, windowsHide: true },
  );
});

test("refuses diagnostics even with a successful exit", async () => {
  const run = vi.fn().mockResolvedValue({ stdout: "", stderr: "diagnostic" });
  expect(await inspectGameState(executable, run)).toMatchObject({ reason: "game-state-unknown" });
});

test("rejects an invalid image name before running tasklist", async () => {
  const run = vi.fn();
  expect(await inspectGameState("a'bad.exe", run)).toMatchObject({ reason: "game-state-unknown" });
  expect(run).not.toHaveBeenCalled();
});
