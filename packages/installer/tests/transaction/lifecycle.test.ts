import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { macBuild, macRolePaths, type pristineRole } from "@geomodforge/contracts";
import { afterEach, expect, test, vi } from "vitest";
import { macosArm64 } from "../../../../scripts/test-support/platform-gates.ts";
import {
  digest,
  observeFile,
  type snapshot,
  verifySnapshot,
} from "../../src/platform/files/snapshot.js";
import { syncDirectory } from "../../src/platform/files/writable.js";
import { publish, recover, withLock } from "../../src/transaction/mutate.js";
import { artifactNames, durable, observeRecords } from "../../src/transaction/records.js";
import { hash, replaceToken, wire } from "./fixtures/durable-format-bytes.js";

const renameTrace = vi.hoisted(() => ({
  destinations: [] as string[],
  fail: "",
}));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return {
    ...fs,
    rename: async (source: string, destination: string) => {
      if (destination.endsWith(renameTrace.fail) && renameTrace.fail)
        throw new Error("Injected rename failure.");
      await fs.rename(source, destination);
      renameTrace.destinations.push(destination);
    },
  };
});

vi.mock("@geomodforge/contracts", async (load) => {
  const actual = await load<typeof import("@geomodforge/contracts")>();
  return {
    ...actual,
    macBuild: {
      ...actual.macBuild,
      gameVersion: "0.0.1",
      store: { ...actual.macBuild.store, buildId: "2" },
      pristine: { ...actual.macBuild.pristine },
    },
  };
});

const scratch: string[] = [];
afterEach(async () => {
  renameTrace.destinations.length = 0;
  renameTrace.fail = "";
  await Promise.all(scratch.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-lifecycle-"));
  scratch.push(root);
  const bundleName = "Geoplanetical.app";
  const paths = Object.entries(artifactNames).map(([key, [stage]]) => {
    const role = key as pristineRole;
    return { role, stage, live: join(root, bundleName, macRolePaths[role]) };
  });
  for (const [index, { role, live }] of paths.entries()) {
    await mkdir(dirname(live), { recursive: true });
    await writeFile(live, `pristine ${role}\n`);
    await chmod(live, 0o640 + index);
  }
  const info = await stat(root, { bigint: true });
  const scope = {
    gameRoot: { path: root, dev: String(info.dev), ino: String(info.ino) },
    bundleName,
  };
  const checked = new Map<string, Awaited<ReturnType<typeof snapshot>>>();
  const renames: string[] = [];
  const verify = {
    inspect: async (path: string) => {
      const info = await observeFile(path, digest);
      checked.set(path, info.snapshot);
      return { ...info.value, mode: info.mode };
    },
    beforeRename: vi.fn(async () => {}),
    verifyInput: async (path: string) => {
      const selected = checked.get(path);
      if (!selected) throw new Error("Missing snapshot.");
      await verifySnapshot(path, selected);
    },
    renamed: async (path: string) => {
      renames.push(path);
    },
    verifySignature: vi.fn(async () => {}),
    syncDirectory: vi.fn(syncDirectory),
    protect: () => {},
  };
  const inventory = async () =>
    new Map(
      await Promise.all(
        paths.map(async ({ role, live }) => [role, await verify.inspect(live)] as const),
      ),
    );
  const originals = await inventory();
  Object.assign(macBuild.pristine, Object.fromEntries(originals));
  const stage = async (directory: string) => {
    const fingerprints = new Map();
    for (const { role, stage } of paths) {
      const path = join(directory, stage);
      const bytes = Buffer.from(`changed ${role}\n`);
      const mode = 0o640;
      await writeFile(path, bytes, { mode });
      fingerprints.set(role, { path, sizeBytes: bytes.length, sha256: hash(bytes), mode });
    }
    return { header: "a".repeat(64), fingerprints };
  };
  const resume = async () => {
    const record = await observeRecords(scope);
    if (!record.activeDirectory) throw new Error("Expected active record.");
    const current = await inventory();
    for (const member of record.members) await verify.inspect(join(root, member.backupPath));
    return recover(
      root,
      record.activeDirectory,
      record.members,
      current,
      record.committed,
      record.restoring,
      record.journalHash,
      record.receiptHash,
      verify,
    );
  };
  return { root, scope, originals, stage, verify, paths, renames, inventory, resume };
}

macosArm64("binds compact v1 records and restores five roles in reverse order, twice", async () => {
  const f = await fixture();
  for (let cycle = 0; cycle < 2; cycle++) {
    renameTrace.destinations.length = 0;
    await withLock(f.root, () => publish(f.scope, f.originals, "2.0.0", f.stage, f.verify));
    const physicalOrder = [
      "Contents/Resources/app.asar.unpacked/renderer/simulation-worker.bundle.js",
      "Contents/Resources/app.asar",
      "Contents/Info.plist",
      "Contents/_CodeSignature/CodeResources",
      "Contents/MacOS/Geoplanetical",
    ].map((path) => join(f.root, "Geoplanetical.app", path));
    expect(f.renames.splice(0)).toEqual(physicalOrder);
    const record = await observeRecords(f.scope);
    expect(record.committed).toBe(true);
    const directory = record.activeDirectory ?? "";
    const frozen = wire("macos", f.scope.gameRoot);
    expect(renameTrace.destinations.splice(0)).toEqual([
      join(directory, "journal.json"),
      ...physicalOrder,
      join(directory, "receipt.json"),
    ]);
    const id = basename(directory);
    let expected = frozen.journal.toString().replaceAll(frozen.transactionId, id);
    expected = replaceToken(expected, "runtimeVersion", "0.0.0", "2.0.0");
    expected = replaceToken(
      expected,
      "headerJsonSha256",
      "29dbaaa34b6de63f2725eaf4b651a0cbded40135a6f82274be922e3443409287",
      "a".repeat(64),
    );
    for (const [index, role] of ["worker", "asar", "plist", "seal", "executable"].entries()) {
      const row = frozen.targets.find((target) => target.role === role);
      if (!row) throw new Error(`Missing frozen role ${role}`);
      for (const [seed, text, mode] of [
        [row.old, `pristine ${role}\n`, 0o640 + index],
        [row.new, `changed ${role}\n`, 0o640],
      ] as const) {
        expected = expected.replace(
          JSON.stringify(seed),
          JSON.stringify({
            sizeBytes: Buffer.byteLength(text),
            sha256: hash(Buffer.from(text)),
            mode,
          }),
        );
      }
    }
    const journal = Buffer.from(expected);
    expect(await readFile(join(directory, durable.journal))).toEqual(journal);
    expect(await readFile(join(directory, durable.receipt))).toEqual(
      Buffer.from(frozen.receipt(journal).toString().replace(frozen.transactionId, id)),
    );
    await f.resume();
    expect(f.renames.splice(0)).toEqual(physicalOrder.reverse());
    expect(renameTrace.destinations.splice(0)).toEqual([
      join(directory, "restoring-receipt.json"),
      ...physicalOrder,
      join(directory, "recovered-journal.json"),
    ]);
    expect(await f.inventory()).toEqual(f.originals);
    expect(await observeRecords(f.scope)).toMatchObject({ recovered: true, prepared: false });
  }
});

for (const gate of [2, 3, 4, 5, 6, 7])
  macosArm64(`keeps backups and omits receipt when publication stops at gate ${gate}`, async () => {
    const f = await fixture();
    let checks = 0;
    f.verify.beforeRename.mockImplementation(async () => {
      if (++checks === gate) throw new Error("Game started.");
    });
    await expect(publish(f.scope, f.originals, "2.0.0", f.stage, f.verify)).rejects.toThrow(
      "Game started.",
    );
    expect(f.renames).toHaveLength(gate - 2);
    const active = await observeRecords(f.scope);
    expect(active).toMatchObject({ prepared: true, committed: false });
    expect(await readdir(active.activeDirectory ?? "")).not.toContain(durable.receipt);
    f.verify.beforeRename.mockReset();
    await f.resume();
    expect(await f.inventory()).toEqual(f.originals);
  });

macosArm64(
  "syncs existing restore intent on a fresh invocation before any restore write",
  async () => {
    const f = await fixture();
    await publish(f.scope, f.originals, "2.0.0", f.stage, f.verify);
    f.renames.length = 0;
    f.verify.syncDirectory.mockRejectedValueOnce(new Error("Directory sync failed."));
    await expect(f.resume()).rejects.toThrow("Directory sync failed.");
    expect(await observeRecords(f.scope)).toMatchObject({ restoring: true });
    expect(f.renames).toEqual([]);
    f.verify.syncDirectory.mockRejectedValueOnce(new Error("Directory sync failed again."));
    await expect(f.resume()).rejects.toThrow("Directory sync failed again.");
    expect(f.renames).toEqual([]);
    await f.resume();
    expect(await f.inventory()).toEqual(f.originals);
  },
);

test("reads independent historical macOS journal and receipt bytes and rejects changed linkage", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-lifecycle-"));
  scratch.push(root);
  const info = await stat(root, { bigint: true });
  const scope = {
    gameRoot: { path: root, dev: String(info.dev), ino: String(info.ino) },
    bundleName: "Geoplanetical.app",
  };
  const frozen = wire("macos", scope.gameRoot);
  Object.assign(
    macBuild.pristine,
    Object.fromEntries(frozen.targets.map(({ role, old }) => [role, old])),
  );
  const directory = join(root, frozen.transactionId);
  await mkdir(directory);
  await writeFile(join(directory, durable.journal), frozen.journal);
  await writeFile(join(directory, durable.receipt), frozen.receipt(frozen.journal));
  expect(await observeRecords(scope)).toMatchObject({ committed: true, prepared: true });
  const orphan = join(root, `${durable.prefix}orphan`);
  await mkdir(orphan);
  await writeFile(join(orphan, durable.receipt), frozen.receipt(frozen.journal));
  await expect(observeRecords(scope)).rejects.toThrow("Conflicting transaction artifact names");
  await rm(orphan, { recursive: true });
  await writeFile(
    join(directory, durable.journal),
    Buffer.concat([frozen.journal, Buffer.from("\n")]),
  );
  await expect(observeRecords(scope)).rejects.toThrow("Receipt does not bind");
});

macosArm64("preserves a prepared journal when final signature verification fails", async () => {
  const f = await fixture();
  f.verify.verifySignature.mockRejectedValueOnce(new Error("Final signature changed."));
  await expect(publish(f.scope, f.originals, "2.0.0", f.stage, f.verify)).rejects.toThrow(
    "Final signature changed.",
  );
  expect(f.renames).toHaveLength(5);
  expect(await observeRecords(f.scope)).toMatchObject({ prepared: true, committed: false });
  await f.resume();
  expect(await f.inventory()).toEqual(f.originals);
});

macosArm64(
  "a failed final sync keeps the published receipt and an explicit restore can resume",
  async () => {
    const f = await fixture();
    f.verify.syncDirectory.mockImplementation(async (path) => {
      if ((await readdir(path)).includes(durable.receipt)) throw new Error("Receipt sync failed.");
      await syncDirectory(path);
    });
    await expect(publish(f.scope, f.originals, "2.0.0", f.stage, f.verify)).rejects.toThrow(
      "Receipt sync failed.",
    );
    expect(await observeRecords(f.scope)).toMatchObject({ committed: true });
    await f.resume();
    expect(await f.inventory()).toEqual(f.originals);
  },
);

macosArm64(
  "reopens a completed archive linked to its restoring receipt after an archive sync error",
  async () => {
    const f = await fixture();
    await publish(f.scope, f.originals, "2.0.0", f.stage, f.verify);
    f.verify.syncDirectory.mockImplementation(async (path) => {
      if ((await readdir(path)).includes(durable.archive)) throw new Error("Archive sync failed.");
      await syncDirectory(path);
    });
    await expect(f.resume()).rejects.toThrow("Archive sync failed.");
    expect(await f.inventory()).toEqual(f.originals);
    expect(await observeRecords(f.scope)).toMatchObject({ prepared: false, recovered: true });
  },
);

macosArm64(
  "retries a failed role-parent sync before archive, even with zero replacements left",
  async () => {
    const f = await fixture();
    await publish(f.scope, f.originals, "2.0.0", f.stage, f.verify);
    const executableParent = dirname(
      join(f.root, "Geoplanetical.app/Contents/MacOS/Geoplanetical"),
    );
    f.renames.length = 0;
    const failExecutableParent = async (path: string) => {
      if (path === executableParent) throw new Error("Executable parent sync failed.");
      await syncDirectory(path);
    };
    f.verify.syncDirectory.mockImplementation(failExecutableParent);
    await expect(f.resume()).rejects.toThrow("Executable parent sync failed.");
    expect(f.renames.splice(0)).toEqual([join(executableParent, "Geoplanetical")]);
    expect(await observeRecords(f.scope)).toMatchObject({ restoring: true, prepared: true });
    await expect(f.resume()).rejects.toThrow("Executable parent sync failed.");
    expect(f.renames).toHaveLength(4);
    expect(await f.inventory()).toEqual(f.originals);
    expect(await observeRecords(f.scope)).toMatchObject({ restoring: true, prepared: true });
    f.renames.length = 0;
    f.verify.syncDirectory.mockImplementation(syncDirectory);
    f.verify.syncDirectory.mockClear();
    await f.resume();
    expect(f.renames).toEqual([]);
    expect(f.verify.syncDirectory).toHaveBeenCalledWith(executableParent);
    expect(await observeRecords(f.scope)).toMatchObject({ recovered: true, prepared: false });
  },
);

macosArm64(
  "retains the prepared journal after the actual receipt rename fails and restores on reopen",
  async () => {
    const f = await fixture();
    renameTrace.fail = "/receipt.json";
    await expect(publish(f.scope, f.originals, "2.0.0", f.stage, f.verify)).rejects.toThrow(
      "Injected rename failure.",
    );
    const record = await observeRecords(f.scope);
    expect(record).toMatchObject({ prepared: true, committed: false });
    expect(await readdir(record.activeDirectory ?? "")).toEqual(
      expect.arrayContaining(["journal.json", "receipt.json.tmp", "backup-executable"]),
    );
    expect(renameTrace.destinations.some((path) => path.endsWith("/receipt.json"))).toBe(false);
    await f.resume();
    expect(await f.inventory()).toEqual(f.originals);
  },
);
