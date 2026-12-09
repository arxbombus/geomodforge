import { expect, test, vi } from "vitest";
import { decideLaunch } from "../src/main/admission/launch.js";
import { nativeConsent, rendererConsent } from "../src/main/admission/renderer-consent.js";
import { workerSupplier } from "../src/main/admission/worker-grants.js";
import { captureInventory, type nativeHost } from "../src/main/native-inventory/inventory.js";

test("a malformed reserved peer stays inert and cannot substitute opened role bytes", async () => {
  const descriptor = JSON.stringify({
    formatVersion: 1,
    sdkRange: "0.1.0",
    runtimeRange: "0.0.0",
    requiredCapabilities: [],
    optionalCapabilities: ["treasury"],
    roles: [{ role: "renderer-entry", path: "geomodforge/ui.js" }],
  });
  const rows = ["good", "bad", "ordinary"].map((id) => {
    const source = { kind: "local" as const, folder: id };
    const data = id === "ordinary" ? {} : { "geomodforge-package": "geomodforge/package.json" };
    return {
      row: { id, version: "1.0.0", source, status: "active", code: true, fingerprint: id },
      candidate: {
        rowKey: `local:${id}|${id}`,
        source,
        root: id,
        manifest: {
          id,
          version: "1.0.0",
          contentApi: 3,
          script: "worker.js",
          locales: { en: "locales/en.json" },
          data: data as Record<string, string>,
        },
      },
      script: {
        modId: id,
        version: "1.0.0",
        file: "worker.js",
        source: id,
        data: (id === "ordinary"
          ? {}
          : { "geomodforge-package": id === "bad" ? "{" : descriptor }) as Record<string, string>,
      },
    };
  });
  const input: nativeHost = {
    snapshot: {
      mode: "normal",
      assets: {},
      conflicts: [],
      order: ["good", "bad", "ordinary"],
      mods: rows.map(({ row }) => row),
    },
    inventory: { candidates: rows.map(({ candidate }) => candidate) },
    scripts: rows.map(({ script }) => script),
  };
  const capture = captureInventory(input);
  const original = Uint8Array.of(1, 2);
  let next = 0;
  const policy = {
    profile: "profile",
    sdkVersion: "0.1.0",
    runtimeVersion: "0.0.0",
    issuedRuntimeRange: "0.0.0",
    workerRecipe: "good",
    capabilities: [],
    canonicalFolder: async (root: string) => root,
    readRole: async () => original,
    approved: () => true,
    newHandle: () => String(++next),
    digest: (text: string) => text,
  };
  const first = input.scripts[0];
  if (!first) throw new Error("Missing fixture");
  first.source = "changed";
  first.data["geomodforge-package"] = "{}";
  const decision = await decideLaunch(capture, policy);
  original[0] = 9;
  expect(decision.ordinary).toEqual([input.scripts[2]]);
  expect(decision.eligible.size).toBe(0);
  expect(decision.rows[0]?.public.rowKey).toBe("local:good|good");
  expect(decision.rows.map(({ public: row }) => row.status)).toEqual(["admitted", "refused"]);
  expect(decision.rows[0]?.view?.roles.get("renderer-entry")).toEqual(Uint8Array.of(1, 2));
  expect(decision.rows[0]?.view?.unavailable).toEqual(["treasury"]);
  const readUnapprovedRole = vi.fn(policy.readRole);
  const relaunched = await decideLaunch(capture, {
    ...policy,
    approved: () => false,
    readRole: readUnapprovedRole,
  });
  expect(relaunched.eligible.size).toBe(0);
  expect(relaunched.rows[0]?.public.status).toBe("approval-required");
  expect(readUnapprovedRole).not.toHaveBeenCalled();
  const peer = capture[1];
  if (!peer?.joined) throw new Error("Missing peer fixture");
  peer.joined.script.source = "good";
  peer.joined.script.data["geomodforge-package"] = JSON.stringify({
    ...JSON.parse(descriptor),
    optionalCapabilities: [],
  });
  let allowed = true;
  const mapped = await decideLaunch(capture, {
    ...policy,
    capabilities: ["treasury"],
    approved: () => allowed,
  });
  expect(mapped.rows.map(({ public: row }) => row.status)).toEqual(["admitted", "admitted"]);
  expect(mapped.eligible.size).toBe(1);
  const supply = workerSupplier(capture, mapped.eligible, () => allowed, policy.newHandle);
  const firstSupply = supply();
  expect(firstSupply.map(({ modId }) => modId)).toEqual(["good", "ordinary"]);
  expect(firstSupply[0]?.data["@geomodforge/launch-grant"]).not.toBe(
    supply()[0]?.data["@geomodforge/launch-grant"],
  );
  allowed = false;
  expect(supply()).toEqual([input.scripts[2]]);
  for (const badSource of ["\uFEFFgood", "good\n", "goof"]) {
    first.source = badSource;
    first.data["geomodforge-package"] = descriptor;
    const refused = await decideLaunch(captureInventory(input), policy);
    expect(refused.rows[0]?.public.status).toBe("refused");
  }
  first.source = "good";
  for (const constraint of [
    { requiredCapabilities: ["treasury"], optionalCapabilities: [] },
    { sdkRange: "9.0.0" },
    { runtimeRange: "9.0.0" },
  ]) {
    first.data["geomodforge-package"] = JSON.stringify({
      ...JSON.parse(descriptor),
      ...constraint,
    });
    const refused = await decideLaunch(captureInventory(input), policy);
    expect(refused.rows[0]?.public.status).toBe("refused");
    expect(refused.eligible.size).toBe(0);
    expect(refused.ordinary).toEqual([input.scripts[2]]);
  }
});

test("native consent confirms explicitly and atomically persists scoped changes", async () => {
  const scope = { profile: "profile", folder: "folder", id: "mod", version: "1.0.0" };
  const row = {
    public: {
      handle: "row",
      id: scope.id,
      version: scope.version,
      rowKey: "local:folder|mod",
      status: "approval-required" as const,
    },
  };
  const path = "profile/geomodforge-renderer-approvals.json";
  const temporary = `${path}.tmp`;
  const file = new Map([[path, "{"]]);
  const rename = vi.fn((from: string, to: string) => {
    const value = file.get(from);
    if (value === undefined) throw new Error("Missing temporary approval file");
    file.set(to, value);
    file.delete(from);
  });
  const show = vi
    .fn()
    .mockResolvedValueOnce({ response: 0 })
    .mockResolvedValueOnce({ response: 1 });
  const host = {
    join: (...parts: string[]) => parts.join("/"),
    readText: (path: string) => file.get(path) ?? "",
    writeText: (path: string, text: string) => {
      file.set(path, text);
    },
    rename,
    show,
  };
  const consent = nativeConsent(scope.profile, host);
  expect(consent.approved(scope)).toBe(false);
  await expect(consent.confirm("approve", row)).resolves.toBe(false);
  await expect(consent.confirm("approve", row)).resolves.toBe(true);
  expect(show).toHaveBeenCalledWith(
    expect.objectContaining({ defaultId: 0, cancelId: 0, detail: "mod 1.0.0" }),
  );
  consent.update(scope, true);
  expect(rename).toHaveBeenCalledExactlyOnceWith(temporary, path);
  const reloaded = nativeConsent(scope.profile, host);
  expect(reloaded.approved(scope)).toBe(true);
  expect(reloaded.approved({ ...scope, folder: "other" })).toBe(false);
  reloaded.update(scope, false);
  expect(nativeConsent(scope.profile, host).approved(scope)).toBe(false);
});

test("AC4 rejects another profile's approval with the same folder, owner and version", () => {
  const scope = { profile: "profile-a", folder: "fixture", id: "owner", version: "1.0.0" };
  let saved: readonly string[] = [];
  rendererConsent([], (keys) => {
    saved = keys;
  }).update(scope, true);

  const check = rendererConsent(saved, () => {
    throw new Error("Reading approval must leave the store untouched");
  });
  expect(check.approved(scope)).toBe(true);
  expect(check.approved({ ...scope, profile: "profile-b" })).toBe(false);
});
