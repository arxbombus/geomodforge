import { join, resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { observeRecords } from "../../src/transaction/records.js";

const io = vi.hoisted(() => ({
  readdir: vi.fn(),
  lstat: vi.fn(),
  realpath: vi.fn(),
  open: vi.fn(),
}));
vi.mock("node:fs/promises", () => io);

test("ignores excluded transaction names before any I/O against a child", async () => {
  const path = resolve("fake-game");
  const excluded = ".geomodforge-transaction-saved_BACKUP";
  io.readdir.mockResolvedValueOnce([excluded]);
  expect(
    await observeRecords({
      gameRoot: { path, dev: "1", ino: "1" },
      bundleName: "Geoplanetical.app",
    }),
  ).toMatchObject({ prepared: false });
  expect(io.readdir.mock.calls).toEqual([[path]]);
  expect(io.readdir).not.toHaveBeenCalledWith(join(path, excluded));
  expect(io.lstat).not.toHaveBeenCalled();
  expect(io.realpath).not.toHaveBeenCalled();
  expect(io.open).not.toHaveBeenCalled();
});
