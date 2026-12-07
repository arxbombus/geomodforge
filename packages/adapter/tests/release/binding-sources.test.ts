import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { bindingCatalog, looseWorkerPath, packedPaths } from "../../src/release/binding-catalog.ts";
import { readBindingSources } from "../../src/release/binding-sources.ts";
import { ContextualError, InputMismatch } from "../../src/shared/install-errors.ts";
import { createMacInstallImage } from "./fixtures/durable-format-image.ts";
import { fixture } from "./fixtures/preflight-image.ts";

const { openOverride } = vi.hoisted(() => ({ openOverride: vi.fn() }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: (...args: Parameters<typeof fs.open>) => openOverride(...args) ?? fs.open(...args),
  };
});

const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
const roots: string[] = [];
afterEach(async () => {
  openOverride.mockReset();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

type fault = "open" | "read" | "close" | "read+close";
type resource = "packed" | "worker";

async function setup(platform: string, target?: resource, fault?: fault) {
  const root = await mkdtemp(join(tmpdir(), "modkit-binding-"));
  roots.push(root);
  const gameRoot = join(root, "game");
  const { profile } =
    platform === "macOS"
      ? await createMacInstallImage(root)
      : await fixture({ gameRoot, manifestPath: join(root, "manifest.acf") });
  const paths = {
    packed: join(gameRoot, profile.asar.path),
    worker: join(gameRoot, profile.looseWorker.path),
  };
  const trace: string[] = [];
  const causes = {
    open: new Error("open fault"),
    read: new Error("read fault"),
    close: new Error("close fault"),
  };
  openOverride.mockImplementation((path, flags) => {
    const member = path === paths.packed ? "packed" : path === paths.worker ? "worker" : undefined;
    if (flags !== "r" || !member) return;
    trace.push(`open ${member}`);
    if (member === target && fault === "open") return Promise.reject(causes.open);
    return fs.open(path, flags).then((file) => {
      if (member === target && (fault === "read" || fault === "read+close")) {
        vi.spyOn(file, "stat").mockImplementation(async () => {
          trace.push(`read ${member}`);
          throw causes.read;
        });
      }
      const close = file.close.bind(file);
      vi.spyOn(file, "close").mockImplementation(async () => {
        await close();
        trace.push(`close ${member}`);
        if (member === target && (fault === "close" || fault === "read+close")) throw causes.close;
      });
      return file;
    });
  });
  return { gameRoot, profile, paths, trace, causes };
}

describe.each(["Windows", "macOS"])("%s", (platform) => {
  test("returns packed and loose binding sources and closes them in read order", async () => {
    const { gameRoot, profile, trace } = await setup(platform);
    const result = await readBindingSources(gameRoot, profile);
    const paths = [...packedPaths, looseWorkerPath] as const;
    expect([...result.keys()]).toEqual(paths);
    for (const path of paths) {
      const expected = bindingCatalog
        .filter(({ source }) => source.path === path)
        .map(({ literal }) => literal)
        .join("\n");
      expect(result.get(path)).toEqual(Buffer.from(expected));
    }
    expect(trace).toEqual(["open packed", "close packed", "open worker", "close worker"]);
  });

  const cases = (["open", "read", "close", "read+close"] as const).flatMap((fault) =>
    (["packed", "worker"] as const).map((resource) => [fault, resource] as const),
  );
  test.each(cases)("keeps the binding projection on %s for %s", async (fault, resource) => {
    const { gameRoot, profile, paths, trace, causes } = await setup(platform, resource, fault);
    const error: unknown = await readBindingSources(gameRoot, profile).catch(
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ContextualError);
    if (!(error instanceof ContextualError)) throw error;
    const operation = fault === "read+close" ? "close" : fault;
    const relativePath = resource === "packed" ? profile.asar.path : profile.looseWorker.path;
    expect(error.name).toBe("Error");
    expect(error.message).toBe(`Read error for ${relativePath}: ${causes[operation].message}`);
    expect(error.operation).toBe(operation);
    expect(error.path).toBe(paths[resource]);
    expect(error.cause).toBe(causes[operation]);
    const expected = resource === "worker" ? ["open packed", "close packed"] : [];
    expected.push(`open ${resource}`);
    if (fault === "read" || fault === "read+close") expected.push(`read ${resource}`);
    if (fault !== "open") expected.push(`close ${resource}`);
    expect(trace).toEqual(expected);
    expect(error.secondary).toStrictEqual(
      fault === "read+close"
        ? [{ operation: "read", path: paths[resource], cause: causes.read }]
        : [],
    );
    if (fault === "read+close") expect(error.secondary[0]?.cause).toBe(causes.read);
  });
});

test("retains the shared mismatch as the binding read cause", async () => {
  const { gameRoot, profile, paths, trace } = await setup("Windows");
  const observed = profile.asar.sizeBytes;
  const expected = observed + 1;
  const error: unknown = await readBindingSources(gameRoot, {
    ...profile,
    asar: { ...profile.asar, sizeBytes: expected },
  }).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(ContextualError);
  if (!(error instanceof ContextualError)) throw error;
  expect(error).toMatchObject({ operation: "read", path: paths.packed, secondary: [] });
  expect(error.cause).toBeInstanceOf(InputMismatch);
  expect(error.cause).toMatchObject({ expected, observed, message: "ASAR size mismatch" });
  expect(trace).toEqual(["open packed", "close packed"]);
});
