import { expect, test, vi } from "vitest";
import { runCli } from "../src/commands/run-cli.js";

test("root help lists author commands and directs players to the installer", async () => {
  const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await runCli([], "1.0.0")).toBe(0);
    const help = stdout.mock.calls.flat().join("\n");
    for (const command of ["init", "check", "build", "dev"]) {
      expect(help).toMatch(new RegExp(`^\\s+${command}\\s`, "m"));
    }
    expect(help).toContain("pnpm run installer --help");
  } finally {
    stdout.mockRestore();
  }
});
