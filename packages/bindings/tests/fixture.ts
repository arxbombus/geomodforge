import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createPackageWithOptions, getRawHeader } from "@electron/asar";
import type { gameBuildKey } from "@geomodforge/contracts";
import { macWorkerLedger } from "../src/targets/macos/worker-ledger.js";
import type { bindingTarget, selector } from "../src/targets/target.js";

const helperNames = [
  "simulation-mod-scripts",
  "simulation-node-worker",
  "simulation-process-manager",
  "simulation-process",
];
const executable = "Contents/MacOS/Geoplanetical";
const plist = "Contents/Info.plist";
const seal = "Contents/_CodeSignature/CodeResources";
const worker = "Contents/Resources/app.asar.unpacked/renderer/simulation-worker.bundle.js";
const asar = "Contents/Resources/app.asar";
const source = { kind: "packed", path: "electron/main.js" } as const;
const boot: selector = {
  id: "main-scheme",
  realm: "main",
  source,
  literal: "boot()",
  context: "scope",
  operation: "replace",
  symbol: "boot",
};
const workerHook: selector = {
  id: "worker-entry",
  realm: "worker",
  source: { kind: "loose-worker", path: worker },
  literal: "worker()",
  operation: "verify",
  symbol: "worker",
};
const treasury: selector = {
  id: "main-worker-scripts",
  realm: "main",
  source,
  literal: "fund()",
  operation: "insert",
  side: "after",
};

export function digest(input: Buffer | string) {
  return createHash("sha256").update(input).digest("hex");
}

export async function fixture(
  run: (value: {
    target: bindingTarget;
    inputs: { build: gameBuildKey; asarHeaderSha256: string; bundleRoot: string };
    asarPath: string;
    helperPath: string;
  }) => Promise<void>,
  options: { contents?: string } = {},
) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "bindings-"));
  try {
    const bundleRoot = join(root, "fixture.app");
    const staging = join(root, "staging");
    async function put(path: string, bytes: string) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    }
    await put(join(staging, "package.json"), '{"version":"1.2.2"}');
    await put(join(staging, "electron/main.js"), options.contents ?? "é scope boot();fund()");
    await put(join(staging, "renderer/simulation-worker.bundle.js"), "worker()");
    for (const name of helperNames) await put(join(staging, "electron", `${name}.js`), name);
    const asarPath = join(bundleRoot, asar);
    await mkdir(dirname(asarPath), { recursive: true });
    await createPackageWithOptions(staging, asarPath, {
      unpack: "{**/simulation-*.js,**/simulation-worker.bundle.js}",
    });
    for (const path of [executable, plist, seal])
      await put(join(bundleRoot, path), path.split("/").at(-1) ?? "");
    async function pin(relative: string) {
      const bytes = await readFile(join(bundleRoot, relative));
      return { sizeBytes: bytes.length, sha256: digest(bytes) };
    }
    const build: gameBuildKey = {
      keyVersion: 1,
      gameVersion: "1.2.2",
      store: { kind: "steam", appId: "940230", buildId: "27160664" },
      target: { platform: "darwin", arch: "arm64" },
      pristine: {
        asar: await pin(asar),
        worker: await pin(worker),
        executable: await pin(executable),
        plist: await pin(plist),
        seal: await pin(seal),
      },
    };
    const header = digest(getRawHeader(asarPath).headerString);
    await run({
      target: {
        build,
        header,
        boot: [boot, workerHook],
        treasury: [treasury],
        workerLedger: macWorkerLedger,
      },
      inputs: { build, asarHeaderSha256: header, bundleRoot },
      asarPath,
      helperPath: join(`${asarPath}.unpacked`, "electron/simulation-process.js"),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
