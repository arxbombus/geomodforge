import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  installerDiagnostic,
  macBuild,
  macRolePaths,
  resultKind,
  specimenRootEnvironment,
} from "@geomodforge/contracts";
import { afterEach, expect, vi } from "vitest";
import { macosArm64 } from "../../../../scripts/test-support/platform-gates.ts";
import { install, restore, status } from "../../src/index.js";
import { FileFailure } from "../../src/model/errors.js";
import { CodeSignatureError } from "../../src/platform/macos/code-signature.js";
import { inspectGameState } from "../../src/platform/macos/game-state.js";
import { withLock } from "../../src/transaction/mutate.js";
import { artifactNames, durable } from "../../src/transaction/records.js";

const fsTrace = vi.hoisted(() => ({
  mutations: [] as [string, string][],
  reads: [] as [string, string][],
  partialStage: false,
  closeStage: false,
  cleanupStage: false,
  manifestRead: "",
}));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const [input, flags] = args;
      const path = String(input);
      const stage = path.includes(".geomodforge-transaction-") && path.endsWith("/app.asar");
      if (
        typeof flags === "number"
          ? flags & (constants.O_WRONLY | constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC)
          : flags && flags !== "r" && flags !== "rs"
      )
        fsTrace.mutations.push(["open", path]);
      const file = await fs.open(...args);
      fsTrace.reads.push(["open", path]);
      const streaming = file.createReadStream.bind(file);
      file.createReadStream = (...args) => {
        fsTrace.reads.push(["hash stream", path]);
        return streaming(...args);
      };
      const readAll = file.readFile.bind(file);
      Object.defineProperty(file, "readFile", {
        value: (...args: Parameters<typeof file.readFile>) => {
          fsTrace.reads.push(["readFile", path]);
          return readAll(...args);
        },
      });
      if (path === fsTrace.manifestRead) {
        file.read = async () => {
          throw new Error("Manifest read failed.");
        };
      }
      if ((stage && fsTrace.closeStage) || path === fsTrace.manifestRead) {
        file[Symbol.asyncDispose] = async () => {
          await file.close();
          throw new Error("File close failed.");
        };
      }
      return file;
    },
    copyFile: (...args: Parameters<typeof fs.copyFile>) => {
      fsTrace.mutations.push(["copyFile", String(args[1])]);
      return fs.copyFile(...args);
    },
    mkdtemp: (prefix: string) => {
      fsTrace.mutations.push(["mkdtemp", prefix]);
      return fs.mkdtemp(prefix);
    },
    rename: async (...args: Parameters<typeof fs.rename>) => {
      await fs.rename(...args);
      fsTrace.mutations.push(["rename", String(args[1])]);
    },
    rmdir: (...args: Parameters<typeof fs.rmdir>) => {
      fsTrace.mutations.push(["rmdir", String(args[0])]);
      return fs.rmdir(...args);
    },
    unlink: (...args: Parameters<typeof fs.unlink>) => {
      fsTrace.mutations.push(["unlink", String(args[0])]);
      return fs.unlink(...args);
    },
    rm: async (...args: Parameters<typeof fs.rm>) => {
      const path = String(args[0]);
      fsTrace.mutations.push(["rm", path]);
      if (fsTrace.cleanupStage && path.includes(".geomodforge-transaction-"))
        throw new Error("Stage removal failed.");
      await fs.rm(...args);
    },
  };
});
const probes = vi.hoisted(() => ({
  running: false,
  failedProcess: false,
  driftDuringRestore: false,
  lateLaunch: false,
  stopAfterWorker: false,
  driftAfterAsar: false,
  signingError: false,
  targetPlist: "",
  stopDuringRestore: false,
  marker: false,
  targetExecutable: "",
  targetWorker: "",
  signed: vi.fn(async () => {}),
  targetAsar: "",
}));
vi.mock("@geomodforge/contracts", async (load) => {
  const actual = await load<typeof import("@geomodforge/contracts")>();
  return { ...actual, macBuild: { ...actual.macBuild, pristine: { ...actual.macBuild.pristine } } };
});
vi.mock("../../src/platform/select.js", async () => {
  const mac = await import("../../src/platform/macos/observe.js");
  return {
    selectPlatform: () => ({
      ...mac,
      checkCodeSignature: probes.signed,
      inspectGameState: async (executable: string) => {
        if (probes.failedProcess)
          return inspectGameState(executable, async () => {
            throw Object.assign(new Error("pgrep failed."), {
              code: 2,
              signal: "SIGTERM",
              stderr: "process table unavailable",
              stdout: "",
            });
          });
        if (probes.driftDuringRestore && (await readFile(probes.targetExecutable)).length === 8) {
          probes.driftDuringRestore = false;
          await writeFile(probes.targetPlist, "third state");
        }
        if (
          probes.driftAfterAsar &&
          (await readFile(probes.targetAsar, "utf8")) === "staged asar"
        ) {
          probes.driftAfterAsar = false;
          await writeFile(probes.targetPlist, "third state");
        }
        return {
          state:
            probes.running ||
            (probes.stopAfterWorker &&
              (await readFile(probes.targetWorker, "utf8")).includes("stage-placeholder")) ||
            (probes.stopDuringRestore && (await readFile(probes.targetExecutable)).length === 8) ||
            (probes.lateLaunch && (await readFile(probes.targetAsar, "utf8")) === "staged asar")
              ? "running"
              : "stopped",
        };
      },
      signStage: async (_bundle: string, directory: string) => {
        if (probes.signingError) throw new Error("codesign sign: tool unavailable");
        for (const name of ["integrity-carrier", "info.plist", "code-resources"])
          await writeFile(
            join(directory, name),
            name === "integrity-carrier"
              ? Buffer.from("cffaedfe0c00000102", "hex")
              : `staged ${name}`,
            { mode: 0o750 },
          );
        return new Map(
          await Promise.all(
            Object.entries(artifactNames).map(async ([role, [name]]) => {
              const path = join(directory, name);
              const bytes = await readFile(path);
              return [
                role,
                {
                  path,
                  mode: (await lstat(path)).mode & 0o7777,
                  sizeBytes: bytes.length,
                  sha256: createHash("sha256").update(bytes).digest("hex"),
                },
              ] as const;
            }),
          ),
        );
      },
    }),
  };
});
vi.mock("../../src/staging/inspect-archive.js", async () => {
  const { macHeader } = await import("@geomodforge/contracts");
  return {
    inspectArchive: async (file: { readFile(): Promise<Buffer> }) =>
      (await file.readFile()).toString() === "staged asar" ? "a".repeat(64) : macHeader,
  };
});
vi.mock("../../src/staging/build-stage.js", () => ({
  buildStage: async (_image: unknown, _bundle: string, directory: string) => {
    const asar = join(directory, artifactNames.asar[0]);
    if (fsTrace.partialStage) {
      try {
        await using file = await open(asar, "wx", 0o640);
        await file.writeFile("partial");
        throw Object.assign(new Error("Stage write failed."), { code: "EIO" });
      } catch (error) {
        throw new FileFailure(asar, error, "asar");
      }
    }
    await writeFile(asar, "staged asar", { mode: 0o640 });
    await writeFile(
      join(directory, artifactNames.worker[0]),
      probes.marker
        ? "original worker\n/* geomodforge-worker-stage-placeholder */"
        : "staged worker",
      { mode: 0o640 },
    );
    return { header: "a".repeat(64) };
  },
}));

let scratch: string | undefined;
afterEach(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true });
  scratch = undefined;
  fsTrace.partialStage = false;
  fsTrace.closeStage = false;
  fsTrace.cleanupStage = false;
  fsTrace.manifestRead = "";
  fsTrace.mutations.length = 0;
  fsTrace.reads.length = 0;
  probes.failedProcess = false;
  probes.driftDuringRestore = false;
  probes.running = false;
  probes.lateLaunch = false;
  probes.stopAfterWorker = false;
  probes.driftAfterAsar = false;
  probes.signingError = false;
  probes.stopDuringRestore = false;
  probes.marker = false;
  probes.signed.mockReset();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function setup() {
  scratch = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-operation-"));
  vi.stubEnv(specimenRootEnvironment, scratch);
  const run = join(scratch, "run-001");
  const root = join(run, "game");
  const bundlePath = join(root, "Geoplanetical.app");
  const manifestPath = join(run, "manifest", "appmanifest_940230.acf");
  const imagePath = join(scratch, "image.json");
  await mkdir(dirname(manifestPath), { recursive: true });
  const manifest = `"AppState" { "appid" "940230" "buildid" "27160664" "installdir" "Geoplanetical" }`;
  await writeFile(manifestPath, manifest);
  const executable = Buffer.from("cffaedfe0c000001", "hex");
  for (const [role, path] of Object.entries(macRolePaths)) {
    const bytes = role === "executable" ? executable : Buffer.from(`original ${role}`);
    const live = join(bundlePath, path);
    await mkdir(dirname(live), { recursive: true });
    await writeFile(live, bytes);
    await chmod(live, role === "executable" ? 0o751 : 0o640);
    Object.assign(macBuild.pristine, {
      [role]: { sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
    });
  }
  const image = await readFile(new URL("../staging/fixtures/image-disabled.txt", import.meta.url));
  await writeFile(imagePath, image);
  probes.targetAsar = join(bundlePath, macRolePaths.asar);
  probes.targetWorker = join(bundlePath, macRolePaths.worker);
  probes.targetPlist = join(bundlePath, macRolePaths.plist);
  probes.targetExecutable = join(bundlePath, macRolePaths.executable);
  const extras = [join(run, "profile", "save.json"), join(bundlePath, "GeoMods", "keep.js")];
  for (const path of extras) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, path, { mode: 0o640 });
  }
  const fingerprints = async (paths: string[]) =>
    Promise.all(
      paths.map(async (path) => [
        (await lstat(path)).mode & 0o7777,
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex"),
      ]),
    );
  const outside = async () =>
    Promise.all(
      [join(run, "profile"), join(bundlePath, "GeoMods")].map(async (dir) => {
        const names = (await readdir(dir, { recursive: true })).sort();
        return Promise.all(
          ["", ...names].map(async (name) => {
            const path = join(dir, name);
            const info = await lstat(path);
            const digest = info.isFile()
              ? createHash("sha256")
                  .update(await readFile(path))
                  .digest("hex")
              : null;
            return { name, directory: info.isDirectory(), mode: info.mode & 0o7777, digest };
          }),
        );
      }),
    );
  const live = () =>
    fingerprints(Object.values(macRolePaths).map((path) => join(bundlePath, path)));
  const inventory = () => readdir(run, { recursive: true }).then((entries) => entries.sort());
  return { bundlePath, manifestPath, imagePath, inventory, image, root, manifest, outside, live };
}

macosArm64(
  "reports a read-only state and refuses running or unauthorized requests without new paths",
  async () => {
    const f = await setup();
    const before = await f.inventory();
    fsTrace.mutations.length = 0;
    probes.running = true;
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "pristine", gameState: "running" },
    });
    expect(await install(f)).toMatchObject({ kind: resultKind.refused });
    probes.running = false;
    vi.stubEnv(specimenRootEnvironment, "");
    expect(await install(f)).toMatchObject({ kind: resultKind.refused });
    expect(await f.inventory()).toEqual(before);
    expect(fsTrace.mutations).toEqual([]);
  },
);

macosArm64(
  "restores after image removal, and installs and restores again after archived intent",
  async () => {
    const f = await setup();
    // The staging and signing seams are synthetic. Keep a valid Mach-O header in the staged role.
    const original = await f.live();
    const outside = await f.outside();
    for (let cycle = 0; cycle < 2; cycle++) {
      const installed = await install(f);
      expect(installed.kind, JSON.stringify(installed)).toBe(resultKind.ok);
      expect(await f.live()).not.toEqual(original);
      expect(await f.outside()).toEqual(outside);
      await rm(f.imagePath);
      expect(await status(f)).toMatchObject({
        kind: resultKind.ok,
        value: { classification: "installed", backups: "valid" },
      });
      expect(await restore(f)).toMatchObject({ kind: resultKind.ok });
      expect(await status(f)).toMatchObject({
        kind: resultKind.ok,
        value: { classification: "pristine", phase: "recovered" },
      });
      expect(await f.live()).toEqual(original);
      expect(await f.outside()).toEqual(outside);
      await writeFile(f.imagePath, f.image);
    }
  },
);

macosArm64("keeps a prepared recovery set when the game starts between role renames", async () => {
  const f = await setup();
  probes.lateLaunch = true;
  expect(await install(f)).toMatchObject({ kind: resultKind.refused });
  const next = await status(f);
  expect(next).toMatchObject({
    kind: resultKind.ok,
    value: { phase: "prepared", backups: "valid" },
  });
  expect(await readFile(join(f.bundlePath, macRolePaths.plist), "utf8")).toBe("original plist");
  probes.lateLaunch = false;
  expect(await restore(f)).toMatchObject({ kind: resultKind.ok });
});

macosArm64(
  "refuses an absent image and a wrong manifest without changing inventories",
  async () => {
    const f = await setup();
    const before = await f.inventory();
    await rm(f.imagePath);
    expect(await install(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { message: expect.stringContaining("ENOENT") },
    });
    await writeFile(f.imagePath, f.image);
    await writeFile(f.manifestPath, f.manifest.replace("27160664", "0"));
    expect(await install(f)).toMatchObject({ kind: resultKind.refused });
    expect(await f.inventory()).toEqual(before);
  },
);

async function transaction(root: string) {
  const path = (await readdir(root)).find((name) => name.startsWith(durable.prefix));
  if (!path) throw new Error("Expected an active transaction.");
  return join(root, path);
}

macosArm64(
  "recognizes a first-rename historical footprint and restores only with intact backups",
  async () => {
    const f = await setup();
    probes.marker = true;
    probes.stopAfterWorker = true;
    expect(await install(f)).toMatchObject({ kind: resultKind.refused });
    probes.stopAfterWorker = false;
    const directory = await transaction(f.root);
    const backup = join(directory, artifactNames.worker[1]);
    const originalWorker = await readFile(backup);
    await rm(backup);
    const before = await f.inventory();
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "marker-era", phase: "prepared", backups: "invalid" },
    });
    expect(await restore(f)).toMatchObject({ kind: resultKind.refused });
    expect(await install(f)).toMatchObject({ kind: resultKind.refused });
    expect(await f.inventory()).toEqual(before);
    await writeFile(backup, originalWorker, { mode: 0o640 });
    expect(await restore(f)).toMatchObject({ kind: resultKind.ok });
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "pristine", phase: "recovered" },
    });
  },
);

macosArm64(
  "preserves restore intent and stops after a late launch on the first restore write",
  async () => {
    const f = await setup();
    const before = await f.live();
    expect(await install(f)).toMatchObject({ kind: resultKind.ok });
    probes.stopDuringRestore = true;
    expect(await restore(f)).toMatchObject({ kind: resultKind.refused });
    probes.stopDuringRestore = false;
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { phase: "restoring", backups: "valid" },
    });
    expect(await readFile(join(f.bundlePath, macRolePaths.seal), "utf8")).toBe(
      "staged code-resources",
    );
    expect(await restore(f)).toMatchObject({ kind: resultKind.ok });
    expect(await f.live()).toEqual(before);
  },
);

macosArm64(
  "keeps classification separate from corrupted backups and refuses third-state live bytes",
  async () => {
    const f = await setup();
    expect(await install(f)).toMatchObject({ kind: resultKind.ok });
    const dir = await transaction(f.root);
    await writeFile(join(dir, artifactNames.worker[1]), "corrupted");
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "installed", backups: "invalid" },
    });
    const installed = await f.live();
    expect(await restore(f)).toMatchObject({ kind: resultKind.refused });
    expect(await f.live()).toEqual(installed);
    await writeFile(join(f.bundlePath, macRolePaths.worker), "third state");
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "unknown", phase: "committed", backups: "invalid" },
    });
    expect(await readdir(dir)).toContain(durable.receipt);
  },
);

macosArm64(
  "refuses a lost required signature probe before creating recovery artifacts",
  async () => {
    const f = await setup();
    const before = await f.inventory();
    probes.signed.mockRejectedValue(new Error("codesign timed out"));
    expect(await install(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { message: "codesign timed out" },
    });
    expect(await f.inventory()).toEqual(before);
  },
);

macosArm64(
  "reports a failed signature verifier ahead of the unrecognized-state comparison",
  async () => {
    const f = await setup();
    probes.signed.mockRejectedValue(
      new CodeSignatureError("verify", f.bundlePath, { code: 2, stderr: "verifier crashed" }),
    );
    const observed = await status(f);
    expect(observed).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "unknown" },
      diagnostics: [
        {
          code: installerDiagnostic.inspection,
          message: expect.stringContaining("verifier crashed"),
        },
        { code: installerDiagnostic.fingerprint },
      ],
    });
  },
);

macosArm64(
  "reports a signed vendor overwrite and retains the prior transaction without writing",
  async () => {
    const f = await setup();
    const roles = Object.values(macRolePaths);
    const original = await Promise.all(roles.map((path) => readFile(join(f.bundlePath, path))));
    expect(await install(f)).toMatchObject({ kind: resultKind.ok });
    await Promise.all(
      roles.map((path, index) => writeFile(join(f.bundlePath, path), original[index] ?? "")),
    );
    const before = await f.inventory();
    expect(await status(f)).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "overwritten", phase: "committed", backups: "valid" },
    });
    expect(await install(f)).toMatchObject({ kind: resultKind.refused });
    expect(await restore(f)).toMatchObject({ kind: resultKind.refused });
    expect(await f.inventory()).toEqual(before);
  },
);

macosArm64(
  "refuses drift introduced during a stopped-process sample before the next publication rename",
  async () => {
    const f = await setup();
    probes.driftAfterAsar = true;
    expect(await install(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { message: expect.stringContaining("Input changed") },
    });
    const directory = await transaction(f.root);
    expect(await readdir(directory)).not.toContain(durable.receipt);
    expect(await readFile(probes.targetPlist, "utf8")).toBe("third state");
    expect(await readFile(join(directory, artifactNames.plist[1]), "utf8")).toBe("original plist");
    expect(await restore(f)).toMatchObject({ kind: resultKind.refused });
  },
);

macosArm64(
  "returns required signing failure evidence and removes the unpublished staging tree",
  async () => {
    const f = await setup();
    const inventory = await f.inventory();
    probes.signingError = true;
    expect(await install(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { message: "codesign sign: tool unavailable" },
    });
    expect(await f.inventory()).toEqual(inventory);
  },
);

macosArm64("opens and hashes live roles and backups once per status observation", async () => {
  const f = await setup();
  expect((await install(f)).kind).toBe(resultKind.ok);
  const directory = await transaction(f.root);
  fsTrace.reads.length = 0;
  expect((await status(f)).kind).toBe(resultKind.ok);
  const paths = Object.entries(artifactNames).flatMap(([role, [, backup]]) => [
    join(directory, backup),
    join(f.bundlePath, macRolePaths[role as keyof typeof macRolePaths]),
  ]);
  for (const path of paths) {
    const events = fsTrace.reads.filter(([, file]) => file === path).map(([event]) => event);
    expect(
      events.filter((event) => event === "open"),
      path,
    ).toEqual(["open"]);
    expect(
      events.filter((event) => event === "hash stream" || event === "readFile"),
      path,
    ).toHaveLength(path === probes.targetAsar ? 2 : 1);
  }
});

macosArm64("keeps status read-only while a competing or stale lock blocks mutation", async () => {
  const f = await setup();
  await withLock(f.root, async () => {
    fsTrace.mutations.length = 0;
    expect((await status(f)).kind).toBe(resultKind.ok);
    expect(fsTrace.mutations).toEqual([]);
    expect(await install(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { message: expect.stringContaining("EEXIST") },
    });
    expect(fsTrace.mutations.map(([event]) => event)).toEqual(["open"]);
  });
  const lock = join(f.root, ".geomodforge-installer.lock");
  await writeFile(lock, '{"pid":0}');
  fsTrace.mutations.length = 0;
  expect((await status(f)).kind).toBe(resultKind.ok);
  expect(fsTrace.mutations).toEqual([]);
  expect((await install(f)).kind).toBe(resultKind.refused);
  expect(await readFile(lock, "utf8")).toBe('{"pid":0}');
  expect(fsTrace.mutations).toEqual([["open", lock]]);
});

macosArm64("refuses backup and live mode-only drift without any role rename", async () => {
  const f = await setup();
  expect((await install(f)).kind).toBe(resultKind.ok);
  const directory = await transaction(f.root);
  const backup = join(directory, artifactNames.worker[1]);
  await chmod(backup, 0o644);
  fsTrace.mutations.length = 0;
  expect(await status(f)).toMatchObject({
    value: { classification: "installed", backups: "invalid" },
  });
  expect((await restore(f)).kind).toBe(resultKind.refused);
  await chmod(backup, 0o640);
  await chmod(probes.targetWorker, 0o644);
  expect(await status(f)).toMatchObject({ value: { classification: "unknown", backups: "valid" } });
  expect((await restore(f)).kind).toBe(resultKind.refused);
  expect(fsTrace.mutations).toEqual([]);
  await chmod(probes.targetWorker, 0o640);
  expect((await restore(f)).kind).toBe(resultKind.ok);
});

macosArm64(
  "reports conflicting receipts as unknown with all five role comparisons and refuses mutation",
  async () => {
    const f = await setup();
    expect((await install(f)).kind).toBe(resultKind.ok);
    const directory = await transaction(f.root);
    await writeFile(
      join(directory, durable.restoring),
      await readFile(join(directory, durable.receipt)),
    );
    fsTrace.mutations.length = 0;
    const observed = await status(f);
    expect(observed).toMatchObject({
      kind: resultKind.ok,
      value: { classification: "unknown" },
      diagnostics: [
        expect.objectContaining({
          code: installerDiagnostic.conflict,
          evidence: expect.arrayContaining(
            Object.keys(macRolePaths).map((role) =>
              expect.objectContaining({ subject: `${role} SHA-256` }),
            ),
          ),
        }),
      ],
    });
    expect(await restore(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { code: installerDiagnostic.conflict },
    });
    expect(fsTrace.mutations).toEqual([]);
  },
);

macosArm64("refuses malformed UTF-8 durable bytes at the actual record path", async () => {
  const f = await setup();
  expect((await install(f)).kind).toBe(resultKind.ok);
  const journal = join(await transaction(f.root), durable.journal);
  await writeFile(journal, Buffer.from([0xff, 0xfe]));
  fsTrace.mutations.length = 0;
  const diagnostic = {
    code: installerDiagnostic.malformed,
    evidence: expect.arrayContaining([
      { kind: "file", path: journal },
      expect.objectContaining({ observed: "ERR_ENCODING_INVALID_ENCODED_DATA" }),
    ]),
  };
  expect(await status(f)).toMatchObject({ kind: resultKind.refused, diagnostic });
  expect(await restore(f)).toMatchObject({ kind: resultKind.refused, diagnostic });
  expect(fsTrace.mutations).toEqual([]);
});

macosArm64(
  "reports manifest absence, identity mismatch, and concurrent read and close failures at the manifest path",
  async () => {
    const f = await setup();
    await rm(f.manifestPath);
    expect(await status(f)).toMatchObject({
      diagnostic: {
        code: installerDiagnostic.missing,
        evidence: expect.arrayContaining([{ kind: "file", path: f.manifestPath }]),
      },
    });
    await writeFile(f.manifestPath, f.manifest.replace("27160664", "0"));
    expect(await status(f)).toMatchObject({
      diagnostic: {
        code: installerDiagnostic.identity,
        evidence: expect.arrayContaining([
          { kind: "comparison", subject: "buildid", expected: "27160664", observed: "0" },
        ]),
      },
    });
    await writeFile(f.manifestPath, f.manifest);
    fsTrace.manifestRead = f.manifestPath;
    expect(await status(f)).toMatchObject({
      diagnostic: {
        message: "Manifest read failed.",
        evidence: [{ kind: "file", path: f.manifestPath }],
        related: [{ code: installerDiagnostic.cleanup, message: "File close failed." }],
      },
    });
  },
);

async function expectCliRefusal(
  fixture: Awaited<ReturnType<typeof setup>>,
  result: Awaited<ReturnType<typeof install>>,
): Promise<void> {
  // Reuse evidence captured from the faulted operation across the CLI's public installer boundary.
  const loader = join(fixture.root, "cli-installer-result.mjs");
  await writeFile(
    loader,
    `import { registerHooks } from "node:module";
const reply = "async () => (" + process.env.GEOMODFORGE_TEST_INSTALL_RESULT + ")";
const module = "export const install = " + reply + "; export const restore = install; export const status = install;";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "@geomodforge/installer") return nextResolve(specifier, context);
    return { url: "data:text/javascript," + encodeURIComponent(module), shortCircuit: true };
  },
});`,
  );
  const bin = join(import.meta.dirname, "../../../cli/dist/geomodforge.js");
  const cli = spawnSync(
    process.execPath,
    [
      "--import",
      loader,
      bin,
      "install",
      "--bundle-path",
      fixture.bundlePath,
      "--manifest-path",
      fixture.manifestPath,
      "--image-path",
      fixture.imagePath,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, GEOMODFORGE_TEST_INSTALL_RESULT: JSON.stringify(result) },
    },
  );
  expect(cli.error).toBeUndefined();
  expect(cli.stderr).toBe("");
  expect(cli.status).toBe(1);
  expect(JSON.parse(cli.stdout)).toEqual(result);
}

macosArm64("reports an actual failed process probe through status, mutation, and CLI", async () => {
  const f = await setup();
  probes.failedProcess = true;
  const diagnostic = {
    code: installerDiagnostic.process,
    message: "pgrep failed.",
    evidence: expect.arrayContaining([
      { kind: "file", path: probes.targetExecutable },
      expect.objectContaining({ subject: "error code", observed: 2 }),
      expect.objectContaining({ subject: "signal", observed: "SIGTERM" }),
      expect.objectContaining({ subject: "stderr", observed: "process table unavailable" }),
    ]),
  };
  expect(await status(f)).toMatchObject({
    diagnostics: [diagnostic],
    value: { gameState: "unknown" },
  });
  const result = await install(f);
  expect(result).toMatchObject({ kind: resultKind.refused, diagnostic });
  await expectCliRefusal(f, result);
});

macosArm64(
  "cleans a partially written stage on retry and retains ordered cleanup faults through CLI",
  async () => {
    const f = await setup();
    const before = await f.live();
    fsTrace.partialStage = true;
    fsTrace.closeStage = true;
    expect(await install(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { message: "Stage write failed.", related: [{ message: "File close failed." }] },
    });
    expect((await readdir(f.root)).some((entry) => entry.startsWith(durable.prefix))).toBe(false);
    fsTrace.cleanupStage = true;
    const result = await install(f);
    await expectCliRefusal(f, result);
    const directory = await transaction(f.root);
    const partial = join(directory, "app.asar");
    expect(result).toMatchObject({
      kind: resultKind.refused,
      diagnostic: {
        message: "Stage write failed.",
        evidence: expect.arrayContaining([
          { kind: "file", path: partial },
          expect.objectContaining({ observed: "asar" }),
        ]),
        related: [
          { code: installerDiagnostic.cleanup, message: "File close failed." },
          {
            code: installerDiagnostic.cleanup,
            message: "Stage removal failed.",
            evidence: [{ kind: "file", path: directory }],
          },
        ],
      },
    });
    expect(await readFile(partial, "utf8")).toBe("partial");
    expect(await f.live()).toEqual(before);
    fsTrace.partialStage = false;
    fsTrace.closeStage = false;
    fsTrace.cleanupStage = false;
    expect((await install(f)).kind).toBe(resultKind.ok);
    expect((await restore(f)).kind).toBe(resultKind.ok);
    expect(await f.live()).toEqual(before);
  },
);

macosArm64(
  "keeps restore intent and stops the next rename on third-state drift mid-restore",
  async () => {
    const f = await setup();
    expect((await install(f)).kind).toBe(resultKind.ok);
    fsTrace.mutations.length = 0;
    probes.driftDuringRestore = true;
    expect(await restore(f)).toMatchObject({
      kind: resultKind.refused,
      diagnostic: { code: installerDiagnostic.changed },
    });
    const directory = await transaction(f.root);
    expect(fsTrace.mutations.filter(([event]) => event === "rename")).toEqual([
      ["rename", join(directory, durable.restoring)],
      ["rename", probes.targetExecutable],
    ]);
    expect(await status(f)).toMatchObject({ value: { phase: "restoring", backups: "valid" } });
    expect((await restore(f)).kind).toBe(resultKind.refused);
  },
);
