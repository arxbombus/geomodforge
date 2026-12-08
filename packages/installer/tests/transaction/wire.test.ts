import { expect, test } from "vitest";
import { journalBytes, receiptBytes } from "../../src/transaction/wire.js";
import { hash, wire } from "./fixtures/durable-format-bytes.js";

test.each(["windows", "macos"] as const)(
  "retains the v1 %s wire bytes without using host paths",
  (profile) => {
    const gameRoot = { path: 'test/"root"\\synthetic', dev: "4", ino: "9" };
    const frozen = wire(profile, gameRoot);
    const windows = profile === "windows";
    const headerJsonSha256 = "29dbaaa34b6de63f2725eaf4b651a0cbded40135a6f82274be922e3443409287";
    if (windows) {
      expect(frozen.targets.map(({ targetPath }) => targetPath)).toEqual([
        "fixture.exe",
        "resources/app.asar",
        "resources/app.asar.unpacked/renderer/simulation-worker.bundle.js",
      ]);
      expect(
        frozen.targets.every(
          ({ old, new: next }) => old.mode === undefined && next.mode === undefined,
        ),
      ).toBe(true);
    }
    const journal = journalBytes({
      schemaVersion: 1,
      transactionId: frozen.transactionId,
      gameRoot,
      state: "prepared",
      adapter: {
        id: windows ? "geoplanetical-win32-x64" : "geoplanetical-darwin-arm64",
        version: 1,
      },
      gameVersion: "0.0.1",
      steamBuildId: "2",
      runtimeVersion: "0.0.0",
      headerJsonSha256,
      targets: frozen.targets,
    });
    expect(journal).toEqual(frozen.journal);
    expect(receiptBytes(1, "committed", frozen.transactionId, hash(journal))).toEqual(
      frozen.receipt(frozen.journal),
    );
  },
);
