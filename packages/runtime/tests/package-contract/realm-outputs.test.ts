import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { bootstrapSelectors, treasurySelectors } from "@geomodforge/bindings";
import { type bindingGroup, type bindingSlot, macBuild } from "@geomodforge/contracts";
import { expect, test, vi } from "vitest";

const realms = ["main", "preload", "renderer", "worker"] as const;
type output = { code: string; label: unknown; snippets: Record<string, string> };

async function readOutput(path: string): Promise<output> {
  return JSON.parse(await readFile(path, "utf8"));
}

test.each(realms)("loads the %s classic entry in isolation", async (realm) => {
  const output = JSON.parse(
    await readFile(new URL(`../../dist/${realm}.json`, import.meta.url), "utf8"),
  ) as output;
  const entry = runInNewContext(`${output.code}\n__geomodforge_${realm}`);
  expect(entry.label).toEqual({
    realm,
    key: { build: macBuild, generatorRevision: "3", bindingSchemaVersion: 1 },
  });
  expect(entry.label).toEqual(output.label);
  expect(Object.keys(output.snippets)).toEqual([]);
});

async function exerciseManager(preload: output, renderer: output) {
  class Element {
    ownerDocument = document;
    children: Element[] = [];
    parentElement?: Element;
    shadow?: Element;
    hidden = false;
    textContent = "";
    onclick?: () => Promise<void>;
    get firstChild(): Element | null {
      return this.children[0] ?? null;
    }
    append(child: Element) {
      this.children.push(child);
      child.parentElement = this;
    }
    remove() {
      const parent = this.parentElement;
      if (parent) parent.children = parent.children.filter((child) => child !== this);
    }
    attachShadow() {
      this.shadow = new Element();
      return this.shadow;
    }
  }
  const document = { createElement: () => new Element() };
  const outlet = new Element();
  let status = "approval-required";
  const row = {
    id: "mod",
    version: "1",
    rowKey: "local:folder|mod",
    source: { kind: "local", folder: "folder" },
  };
  let inventory: (typeof row)[] = [];
  let pendingList: Promise<void> | undefined;
  const script = "geomodforge://ui/lease/ui.js";
  const invoke = vi.fn(async (channel: string) => {
    switch (channel) {
      case "geomodforge:runtime:list":
        if (pendingList) await pendingList;
        return inventory.map(({ id, version, rowKey }) => ({
          id,
          version,
          rowKey,
          handle: "row",
          status,
        }));
      case "geomodforge:runtime:subscribe":
        return "subscription";
      case "geomodforge:runtime:view":
        return { handle: "row", revision: 0, pairing: null, script, unavailable: [] };
      default:
        return true;
    }
  });
  const window = { document, addEventListener: vi.fn(), geomodforge: undefined as unknown };
  runInNewContext(preload.snippets["preload-desktop"] ?? "", {
    contextBridge: {
      exposeInMainWorld: (_key: string, api: unknown) => {
        window.geomodforge = api;
      },
    },
    ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn() },
  });
  const component = vi.fn(() => "Admitted page");
  const loadRole = vi.fn(async () => ({
    register: (register: (page: unknown) => void) => {
      register({ title: "Admitted", component });
    },
  }));
  const clear = { clear: vi.fn(), release: vi.fn(), flush: vi.fn() };
  const shell = runInNewContext(
    `
    let c=false, h="manage";
    ${renderer.snippets["renderer-manager"]}}
    ${bootstrapSelectors.find(({ id }) => id === "renderer-manager-close")?.literal}
    ${renderer.snippets["renderer-manager-close"]} C.flush(); }}
    function te() { ie(undefined); }
    function re() { te(); }
    re();
    ${renderer.snippets["renderer-shell"]?.replace("import(url)", "loadRole(url)")}window.__geo={};
    ({ open() { c=true; }, select: ie, close: Ie });
  `,
    {
      window,
      queueMicrotask,
      document,
      loadRole,
      A: () => outlet,
      T: clear,
      q: clear,
      R: clear,
      C: clear,
      e: { classList: { add: vi.fn() } },
    },
  );
  expect(clear.clear).toHaveBeenCalledTimes(2);
  expect(invoke).not.toHaveBeenCalled();
  inventory = [row];
  shell.open();
  const copy = { ...row, rowKey: "local:copy|mod", source: { kind: "local", folder: "copy" } };
  async function expectCopyHasNoPanel() {
    const reply = Promise.withResolvers<void>();
    pendingList = reply.promise;
    const actionCount = () =>
      invoke.mock.calls.filter(
        ([channel]) =>
          channel === "geomodforge:runtime:approve" || channel === "geomodforge:runtime:withdraw",
      ).length;
    const before = actionCount();
    try {
      shell.select(copy);
      await outlet.firstChild?.firstChild?.onclick?.();
      expect(actionCount()).toBe(before);
      expect(outlet.firstChild).toBeNull();
    } finally {
      pendingList = undefined;
      reply.resolve();
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(outlet.firstChild).toBeNull();
  }
  await expectCopyHasNoPanel();
  expect(invoke).not.toHaveBeenCalledWith("geomodforge:runtime:approve", "row");
  shell.select(row);
  await vi.waitFor(() =>
    expect(outlet.firstChild?.firstChild?.textContent).toBe("Approve Geo ModForge page"),
  );
  await expectCopyHasNoPanel();
  shell.select(row);
  await vi.waitFor(() =>
    expect(outlet.firstChild?.firstChild?.textContent).toBe("Approve Geo ModForge page"),
  );
  await outlet.firstChild?.firstChild?.onclick?.();
  expect(invoke).toHaveBeenCalledWith("geomodforge:runtime:approve", "row");
  status = "admitted";
  shell.select(row);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("geomodforge:runtime:mount", "row", null, 0, script, true),
  );
  expect(component).toHaveBeenCalledOnce();
  expect(loadRole).toHaveBeenCalledExactlyOnceWith(script);
  const panel = outlet.firstChild;
  shell.select(row);
  await vi.waitFor(() =>
    expect(invoke.mock.calls.filter(([name]) => name.endsWith(":list"))).toHaveLength(7),
  );
  expect(outlet.firstChild).toBe(panel);
  expect(component).toHaveBeenCalledOnce();
  await expectCopyHasNoPanel();
  expect(invoke).not.toHaveBeenCalledWith("geomodforge:runtime:withdraw", "row");
  expect(loadRole).toHaveBeenCalledOnce();
  shell.select(row);
  await vi.waitFor(() =>
    expect(outlet.firstChild?.firstChild?.textContent).toBe("Withdraw Geo ModForge page approval"),
  );
  await outlet.firstChild?.firstChild?.onclick?.();
  expect(invoke).toHaveBeenCalledWith("geomodforge:runtime:withdraw", "row");
  shell.close();
  expect(outlet.firstChild).toBeNull();
  expect(invoke).toHaveBeenCalledWith("geomodforge:runtime:unsubscribe", "subscription");
}

function group(selectors: typeof bootstrapSelectors): bindingGroup {
  const symbolSlots: Partial<
    Record<(typeof realms)[number], Partial<Record<bindingSlot, string>>>
  > = {};
  const hooks = selectors.map((selector) => {
    const bytes = Buffer.from(selector.literal);
    if (selector.symbol) {
      const slots = symbolSlots[selector.realm] ?? {};
      slots[selector.id] = selector.symbol;
      symbolSlots[selector.realm] = slots;
    }
    const common = {
      id: selector.id,
      slot: selector.id,
      source: selector.source,
      startByte: 10,
      endByte: 10 + bytes.length,
      expectedBytes: bytes.toString("base64"),
    };
    return selector.operation === "insert"
      ? { ...common, operation: selector.operation, side: selector.side }
      : { ...common, operation: selector.operation };
  });
  return { hooks, symbolSlots, unpackedEvidence: [] };
}

test("bound builds preserve startup, manager folder identity and worker construction", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "geomodforge-runtime-"));
  try {
    const packPath = join(scratch, "pack.json");
    const reportPath = join(scratch, "report.json");
    const key = { build: macBuild, generatorRevision: "3", bindingSchemaVersion: 1 };
    const available = { kind: "available" };
    const unavailable = { kind: "unavailable", diagnostic: { code: "binding/anchor-missing" } };
    async function build(pack: unknown, report: unknown) {
      await writeFile(packPath, JSON.stringify(pack));
      await writeFile(reportPath, JSON.stringify(report));
      return spawnSync(
        process.execPath,
        [
          "scripts/build-runtime.ts",
          "--pack",
          packPath,
          "--report",
          reportPath,
          "--out-dir",
          scratch,
        ],
        { encoding: "utf8" },
      );
    }
    const boot = group(bootstrapSelectors);
    for (const complete of [false, true]) {
      const pack = {
        key,
        boot,
        capabilities: complete ? { treasury: group(treasurySelectors) } : {},
      };
      const report = {
        key,
        bootstrap: available,
        capabilities: { treasury: complete ? available : unavailable },
      };
      const result = await build(pack, report);
      expect(result.status, result.stderr).toBe(0);
      const outputs = await Promise.all(
        realms.map((realm) => readOutput(join(scratch, `${realm}.json`))),
      );
      const [main, preload, renderer, worker] = outputs;
      if (!main || !preload || !renderer || !worker) throw new Error("Expected outputs");
      for (const [index, output] of outputs.entries())
        expect(output.label).toEqual({ key, realm: realms[index] });

      const registerSchemesAsPrivileged = vi.fn();
      runInNewContext(
        `registerSchemesAsPrivileged([${main.snippets["mod-protocol"]}{ scheme: 'geomod' }]);`,
        { registerSchemesAsPrivileged },
      );
      expect(registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([
        {
          scheme: "geomodforge",
          privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true },
        },
        { scheme: "geomod" },
      ]);
      expect(main.code).not.toMatch(/\.protocol\.(?:handle|unhandle)\(\s*["']geomod["']/);
      expect(main.code).toMatch(/\.protocol\.handle\(\s*["']geomodforge["']/);
      expect(main.code).toMatch(/\.protocol\.unhandle\(\s*["']geomodforge["']/);

      expect(renderer.snippets["script-csp"]).toBe("script-src 'self' geomodforge://ui");
      expect(renderer.snippets["style-csp"]).toBe("style-src 'self' geomodforge://ui");

      const installed = vi.fn();
      runInNewContext(preload.snippets["preload-desktop"] ?? "", {
        contextBridge: { exposeInMainWorld: installed },
        ipcRenderer: {},
      });
      expect(installed).toHaveBeenCalledWith(
        "geomodforge",
        expect.objectContaining({ list: expect.any(Function) }),
      );
      await exerciseManager(preload, renderer);
      const shell = renderer.snippets["renderer-shell"];
      const publish = renderer.snippets["renderer-promotion"];
      const window = {
        document: {},
        addEventListener: vi.fn(),
        geomodforge: {
          list: async () => [{ handle: "handle", id: "mod" }],
          subscribe: async () => vi.fn(),
          view: async () => ({ handle: "handle", pairing: null, revision: 0 }),
          mount: async () => true,
        },
      };
      const nativeSession = (id: string, sessionId: number) => ({
        client: {
          worker: { id },
          sessionEpoch: 1,
          closed: false,
          status: { sessionId: sessionId as number | null, sessionEpoch: 1 },
          on: vi.fn((_event: string, _status: () => void) => vi.fn()),
        },
        on: vi.fn(() => vi.fn()),
        dispose: vi.fn(async () => {}),
        queryView: vi.fn(async () => 42),
      });
      const first = nativeSession("first", 31);
      const second = nativeSession("second", 49);
      const attach = vi.fn(() => 5);
      const scenario = runInNewContext(
        `let He; ${shell}window.__geo={}; ({
          publish(s) { return ${publish ?? "undefined"}; },
          runtime: globalThis.__geomodforge_renderer,
        })`,
        { window, ygt: { attach } },
      );
      if (publish) {
        expect(scenario.publish(first)).toBe(5);
        const cleanup = vi.fn(() => {
          expect(attach).toHaveBeenCalledTimes(1);
          expect(scenario.runtime.own("peer", vi.fn())).toBeUndefined();
        });
        const old = scenario.runtime.own("mod", cleanup);
        expect(old.key.campaign).toEqual({
          connectionId: "first",
          sessionId: "31",
          sessionEpoch: 1,
        });
        expect(scenario.publish(second)).toBe(5);
        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(attach).toHaveBeenLastCalledWith(second);
        await first.dispose();
        const successor = scenario.runtime.own("mod", vi.fn());
        expect(successor.key.campaign.sessionId).toBe("49");
        const mounted = vi.fn();
        const close = await scenario.runtime.mount(
          "handle",
          async (
            _view: unknown,
            request: (owner: unknown, operation: [string, string]) => () => Promise<unknown>,
          ) => {
            mounted.mockImplementation(() => request(successor, ["queryView", "view"]));
            return { mount: () => vi.fn(), discard: vi.fn() };
          },
        );
        const dispatch = mounted();
        await expect(dispatch()).resolves.toBe(42);
        expect(second.queryView).toHaveBeenCalledWith("view", undefined);
        const stale = mounted();
        second.client.status = { sessionId: null, sessionEpoch: 1 };
        second.client.on.mock.calls[0]?.[1]();
        await expect(stale()).resolves.toBeUndefined();
        close();
        expect(scenario.runtime.own("peer", vi.fn())).toBeUndefined();
      }
      const workerBoot = worker.snippets["worker-entry"];
      const trace: string[] = [];
      const native = runInNewContext(
        `class LEt {constructor(){mark('host');}} var Jia=mark('self'),${workerBoot}pQo=new LEt; pQo;`,
        {
          mark: (stage: string) => trace.push(stage),
        },
      );
      expect(native).toBeDefined();
      expect(trace).toEqual(["self", "host"]);
      expect(Boolean(publish)).toBe(complete);
      expect(worker.snippets["worker-enrollment"]).toBeUndefined();
      if (complete) {
        const observed = runInNewContext(
          `
          class LEt {
            sessionId=31; sessionEpoch=7;
            boot(g) { ${worker.snippets["worker-campaign-boot"]} catch {} }
            requireSession() { return this.sim; }
            ${worker.snippets["worker-status"]}
          }
          var ${workerBoot}pQo=new LEt;
          pQo.boot({});
          const ready=pQo.status();
          pQo.sim={};
          [ready,pQo.status()];
        `,
          { Bhr: vi.fn(), $Ft: vi.fn(), EQo: () => ({}) },
        );
        expect(observed).toEqual([
          { sessionId: 31, sessionEpoch: 7, commitRevision: undefined },
          {
            sessionId: null,
            sessionEpoch: 7,
            commitRevision: undefined,
          },
        ]);
      }

      const records = [
        { modId: "peer", version: "1", file: "worker.js", source: "ordinary", data: {} },
        {
          modId: "reserved",
          version: "1.0.0",
          file: "worker.js",
          source: "must not execute",
          data: {
            "geomodforge-package": JSON.stringify({
              formatVersion: 1,
              sdkRange: "0.1.0",
              runtimeRange: "0.0.0",
              requiredCapabilities: [],
              optionalCapabilities: [],
              roles: [{ role: "renderer-entry", path: "geomodforge/ui.js" }],
            }),
          },
        },
      ];
      const source = { kind: "local", folder: "folder" };
      const ordinary = records[0];
      if (!ordinary) throw new Error("Missing ordinary fixture");
      const last = { ...ordinary, modId: "last" };
      for (const { scripts, fallback } of [
        { scripts: [...records, last], fallback: false },
        { scripts: [...records, last], fallback: true },
        { scripts: [], fallback: false },
      ]) {
        const events: string[] = [];
        const snapshot = {
          assets: {
            flags: { shared: { modId: "refused" } },
            modTexts: { refused: { modId: "refused" } },
          },
          conflicts: [{ family: "flags", key: "shared", previous: "peer", winner: "refused" }],
        };
        const refused = scripts.length
          ? {
              ...ordinary,
              modId: "refused",
              data: {
                "geomodforge-package": JSON.stringify({
                  formatVersion: 1,
                  sdkRange: "0.1.0",
                  runtimeRange: "0.0.0",
                  requiredCapabilities: ["future"],
                  optionalCapabilities: [],
                  roles: [{ role: "renderer-entry", path: "geomodforge/ui.js" }],
                }),
              },
            }
          : undefined;
        const all = refused ? [...scripts, refused] : scripts;
        const modHost = {
          snapshot: {
            ...snapshot,
            mode: "normal",
            order: all.map(({ modId }) => modId),
            mods: all.map((script) => ({
              id: script.modId,
              version: script.version,
              code: true,
              status: "active",
              source,
            })),
          },
          inventory: {
            candidates: [
              {
                root: "malformed",
                rowKey: "local:malformed|",
                source: { kind: "local", folder: "malformed" },
              },
              ...all.map(({ modId, version, data }) => ({
                root: modId,
                rowKey: `local:folder|${modId}`,
                source,
                manifest: {
                  id: modId,
                  version,
                  contentApi: 3,
                  script: "worker.js",
                  locales: { en: "locales/en.json" },
                  data: Object.hasOwn(data, "geomodforge-package")
                    ? { "geomodforge-package": "geomodforge/package.json" }
                    : {},
                },
              })),
            ],
          },
          scripts: all,
        };
        const ready = await runInNewContext(
          `(async()=>{let modScripts, desktopReady=false, calls=0;
          const createWindow=()=>{if (!desktopReady) throw Error('not ready'); calls++; mark('window');};
          const assets = modHost.snapshot.assets, images = new Map([["peer-image", 1], ["refused-image", 2]]);
          if (modHost.scripts.length) for (const [id, asset] of contributions) {
            ${main.snippets["main-presentation"]}
          }
          ${main.snippets["main-mod-snapshot"]}
          const supply = () => modScripts;
          return { calls, supplied:supply(), images: [...images.keys()] };
        })()`,
          {
            modHost,
            contributions: [
              [
                "peer",
                {
                  family: "flags",
                  key: "shared",
                  publicValue: { color: "blue" },
                  url: "peer-image",
                },
              ],
              [
                "refused",
                {
                  family: "flags",
                  key: "shared",
                  publicValue: { color: "red" },
                  url: "refused-image",
                },
              ],
              ["refused", { family: "modTexts", key: "refused", publicValue: { en: {} } }],
            ],
            mark: (event: string) => events.push(event),
            app: { getPath: () => "/profile" },
            require(name: string) {
              switch (name) {
                case "./mods/mod-files":
                  return {
                    readModFile: async (root: string, path: string, limit: number) => {
                      await Promise.resolve();
                      events.push(`${root}:${path}:${limit}`);
                      return Uint8Array.of(42);
                    },
                  };
                case "./mods/mod-manifest":
                  return { MOD_LIMITS: { scriptBytes: 100 } };
                case "node:crypto":
                  return {
                    randomUUID: () => {
                      if (fallback) throw new Error("Admission owner failed");
                      return "row-id";
                    },
                    createHash: () => ({ update: () => ({ digest: () => "digest" }) }),
                  };
                case "node:fs":
                  return {
                    readFileSync: () =>
                      JSON.stringify([
                        JSON.stringify(["/profile", "reserved", "reserved", "1.0.0"]),
                      ]),
                  };
                case "node:fs/promises":
                  return { realpath: async (root: string) => root };
                case "node:path":
                  return { join };
                case "electron":
                  return {};
                default:
                  throw new Error(name);
              }
            },
          },
        );
        expect(ready.calls).toBe(1);
        if (refused) {
          expect(modHost.snapshot.assets.flags).toEqual({
            shared: { modId: "peer", color: "blue" },
          });
          expect(modHost.snapshot.assets.modTexts).toEqual({});
          expect(modHost.snapshot.conflicts).toEqual([]);
          expect(ready.images).toEqual(["peer-image"]);
          expect(modHost.snapshot.mods.find(({ id }) => id === "refused")?.status).toBe("active");
        }
        expect(ready.supplied).toEqual(scripts.length ? [ordinary, last] : []);
        expect(events).toEqual(
          scripts.length && !fallback ? ["reserved:geomodforge/ui.js:100", "window"] : ["window"],
        );
      }
    }

    const pack = { key, boot, capabilities: {} };
    const report = { key, bootstrap: available, capabilities: { treasury: unavailable } };
    expect((await build(pack, { ...report, key: { ...key, generatorRevision: "1" } })).status).toBe(
      1,
    );
    expect((await build(pack, { ...report, capabilities: { treasury: available } })).status).toBe(
      1,
    );
    const wrongOperation = boot.hooks.map((hook) =>
      hook.id === "main-mod-snapshot" ? { ...hook, operation: "insert", side: "before" } : hook,
    );
    expect(
      (await build({ ...pack, boot: { ...boot, hooks: wrongOperation } }, report)).status,
    ).toBe(1);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
