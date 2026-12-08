import { resultKind } from "@geomodforge/contracts";
import { install, restore, status } from "@geomodforge/installer";
import { afterEach, expect, test, vi } from "vitest";
import { runCli } from "../src/commands/run-cli.js";

vi.mock("@geomodforge/installer", () => ({
  install: vi.fn(),
  restore: vi.fn(),
  status: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const target = { bundlePath: "/bundle", manifestPath: "/manifest" };
const flags = ["--bundle-path", target.bundlePath, "--manifest-path", target.manifestPath];

test("routes explicit input to each installer root operation", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  for (const [command, invoke] of Object.entries({ install, status, restore })) {
    const image = command === "install" ? ["--image-path", "/image"] : [];
    vi.mocked(invoke as typeof status).mockResolvedValueOnce({ kind: resultKind.ok } as Awaited<
      ReturnType<typeof status>
    >);
    expect(await runCli([command, ...flags, ...image], "1.0.0")).toBe(0);
    expect(invoke).toHaveBeenCalledWith(
      command === "install" ? { ...target, imagePath: "/image" } : target,
    );
  }
});

test("maps refusal and usage to separate exit codes", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.mocked(status).mockResolvedValueOnce({ kind: resultKind.refused } as Awaited<
    ReturnType<typeof status>
  >);
  expect(await runCli(["status", ...flags], "1.0.0")).toBe(1);
  expect(await runCli(["install", ...flags], "1.0.0")).toBe(2);
  expect(install).not.toHaveBeenCalled();
});
