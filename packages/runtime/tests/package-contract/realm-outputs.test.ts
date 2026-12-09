import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { bootstrapSelectors, macWorkerLedger, treasurySelectors } from "@geomodforge/bindings";
import {
  type bindingGroup,
  bindingSlot,
  type boundBuildReceipt,
  canonicalJson,
  createBindingKey,
  durableRecord,
  helperMembers,
  launchCarrier,
  macBuild,
  macUnpackedPrefix,
  mainHookApi,
  nativePackage,
  qualificationRunnerOption,
  realmId,
  rendererLinkage,
  rendererRoleRows,
  reservedDescriptorKey,
  runtimeGlobalPrefix,
} from "@geomodforge/contracts";
import { JSDOM, ResourceLoader } from "jsdom";
import { expect, onTestFinished, test, vi } from "vitest";

const realms = ["main", "preload", "renderer", "worker"] as const;
const journalSha256 = "a".repeat(64);
const launchDecision = {
  launchId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  journalSha256,
  main: { realm: realmId.main, key: createBindingKey() },
};
const rendererDecision = {
  decision: launchDecision,
  preload: { realm: realmId.preload, key: createBindingKey() },
};
const workerProcess = { env: { [launchCarrier.environment]: JSON.stringify(launchDecision) } };
const preloadProcess = { isMainFrame: true };
const sendSync = () => launchDecision;

type output = {
  code: string;
  label: unknown;
  snippets: Record<string, string>;
  receipt?: boundBuildReceipt;
};

async function readOutput(path: string): Promise<output> {
  return JSON.parse(await readFile(path, "utf8"));
}

test("emits the canonical guarded recipe and all browser-production namespace exports", async () => {
  const directory = new URL("../../dist/linkage/v1/", import.meta.url);
  const worker = await readFile(new URL("worker.js", directory), "utf8");
  const linkage = JSON.parse(await readFile(new URL("renderer-linkage.json", directory), "utf8"));
  expect(linkage).toMatchObject({
    version: 1,
    runtimeRange: "0.0.0",
    broker: "__geomodforgeRegisterV1",
    roles: { script: "geomodforge/ui.js", optionalStyle: "geomodforge/styles.css" },
  });
  const sdk = JSON.parse(
    await readFile(new URL("../../../sdk/package.json", import.meta.url), "utf8"),
  );
  const installedVersion = async (specifier: string, root: URL) => {
    const manifest = new URL(`node_modules/${specifier}/package.json`, root);
    return JSON.parse(await readFile(manifest, "utf8")).version;
  };
  const projectRoot = new URL("../../../../", import.meta.url);
  const runtimeRoot = new URL("../../", import.meta.url);
  expect(linkage.pins.plugin).toBe(await installedVersion("@solidjs/vite-plugin", projectRoot));
  expect(linkage.pins.compiler).toBe(await installedVersion("@solidjs/compiler", projectRoot));
  for (const [key, specifier] of Object.entries(rendererLinkage.specifiers)) {
    expect(linkage.pins[key]).toBe(sdk.dependencies[specifier]);
    expect(linkage.pins[key]).toBe(await installedVersion(specifier, runtimeRoot));
  }
  const packages = Object.values(rendererLinkage.specifiers);
  const enumeration = spawnSync(
    process.execPath,
    [
      "--conditions=browser",
      "--conditions=production",
      "--input-type=module",
      "--eval",
      `const roots = ${JSON.stringify(packages)};
    const rows = [];
    for (const specifier of roots) {
      const namespace = await import(specifier);
      if (namespace.isServer === true) throw new Error("Expected browser namespace");
      for (const name of Object.keys(namespace)) rows.push({ specifier, name, hostKey: specifier + ":" + name });
    }
    process.stdout.write(JSON.stringify(rows));`,
    ],
    { cwd: new URL("../../", import.meta.url), encoding: "utf8" },
  );
  expect(enumeration.stderr).toBe("");
  expect(enumeration.status).toBe(0);
  expect(linkage.imports).toHaveLength(JSON.parse(enumeration.stdout).length);
  expect(linkage.imports).toEqual(expect.arrayContaining(JSON.parse(enumeration.stdout)));
  expect(linkage.imports.map(({ hostKey }: { hostKey: string }) => hostKey)).toEqual(
    linkage.imports.map(({ hostKey }: { hostKey: string }) => hostKey).sort(),
  );
  expect(worker).toMatch(/^[\x20-\x7e\n]+\n$/);
  const command = vi.fn();
  runInNewContext(worker, { geo: { command } });
  expect(command).not.toHaveBeenCalled();
  const read = vi.fn();
  const credit = vi.fn();
  runInNewContext(worker, {
    geo: { command, geomodforgeTreasury: Object.freeze({ read, credit }) },
  });
  expect(command.mock.calls.map(([name, options]) => [name, options])).toEqual([
    ["geomodforge_treasury_read", { rules: false }],
    ["geomodforge_treasury_credit", { rules: true }],
  ]);
  const args = ["connection", "session", 1, "request"];
  command.mock.calls[0]?.[2](args);
  command.mock.calls[1]?.[2](args);
  expect(read.mock.calls[0]?.[0]).toBe(args);
  expect(credit.mock.calls[0]?.[0]).toBe(args);
});

test("rejects command collisions before writing build artifacts", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "geomodforge-linkage-"));
  try {
    const commands = join(scratch, "commands.json");
    const output = join(scratch, "output");
    const build = () =>
      spawnSync(
        process.execPath,
        ["scripts/build-runtime.ts", "--native-commands", commands, "--out-dir", output],
        { encoding: "utf8" },
      );
    for (const names of [["example", "example"], ["geomodforge_treasury_credit"]]) {
      await writeFile(commands, JSON.stringify([names]));
      expect(build().stderr).toContain("Invalid, duplicate or reserved native command");
      expect(await readdir(scratch)).toEqual(["commands.json"]);
    }
    await writeFile(commands, JSON.stringify([["example"], ["example"]]));
    const result = build();
    expect(result.status, result.stderr).toBe(0);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test.each(realms)("loads the %s classic entry in isolation", async (realm) => {
  const output = JSON.parse(
    await readFile(new URL(`../../dist/${realm}.json`, import.meta.url), "utf8"),
  ) as output;
  const entry = runInNewContext(`${output.code}\n__geomodforge_${realm}`);
  expect(entry.label).toEqual({
    realm,
    key: { build: macBuild, generatorRevision: "5", bindingSchemaVersion: 1 },
  });
  expect(entry.label).toEqual(output.label);
  expect(Object.keys(output.snippets)).toEqual([]);
});

type qualification = { script: Buffer; style?: Buffer; retainStimulus?: boolean };
const qualificationRunner = "scripts/build-qualification-mod.ts";

async function exerciseManager(
  preload: output,
  renderer: output,
  manifest: string | URL,
  qualification?: qualification,
) {
  const script = "geomodforge://ui/lease/ui.js";
  const style = qualification?.style ? "geomodforge://ui/lease/styles.css" : undefined;
  const roleSource = `globalThis.${rendererLinkage.broker}(document.currentScript, imports => {
    globalThis.captureImports(imports);
    return register => register({ title: "Admitted", component: globalThis.component });
  });`;
  const { imports } = JSON.parse(await readFile(manifest, "utf8"));
  const loadRole = vi.fn((_url: string) =>
    Promise.resolve(qualification?.script ?? Buffer.from(roleSource)),
  );
  class Resources extends ResourceLoader {
    override fetch(url: string): ReturnType<ResourceLoader["fetch"]> {
      if (url === script) return Object.assign(loadRole(url), { abort() {} });
      if (url === style && qualification?.style)
        return Object.assign(Promise.resolve(qualification.style), { abort() {} });
      return null;
    }
  }
  const dom = new JSDOM("<main></main>", { resources: new Resources(), runScripts: "dangerously" });
  const window = dom.window;
  onTestFinished(() => window.close());
  const document = window.document;
  const fixtureLog = vi.spyOn(window.console, "info").mockImplementation(() => {});
  const registerPage = vi.fn();
  const cleanup = vi.fn();
  const cleanupKey = rendererLinkage.hostKey(rendererLinkage.specifiers.solid, "onCleanup");
  if (qualification) {
    const defineProperty = window.Object.defineProperty;
    window.Object.defineProperty = <T>(
      target: T,
      key: PropertyKey,
      descriptor: PropertyDescriptor,
    ) => {
      if (target !== window || key !== rendererLinkage.broker)
        return defineProperty(target, key, descriptor);
      const broker = descriptor.value;
      return defineProperty(target, key, {
        ...descriptor,
        value(
          element: HTMLScriptElement,
          factory: (imports: object) => (register: (page: unknown) => void) => void,
        ) {
          expect(element).toBe(document.currentScript);
          expect(element.src).toBe(script);
          broker(element, (imports: Record<string, unknown>) => {
            captureImports(imports);
            const onCleanup = imports[cleanupKey] as (callback: () => void) => void;
            const observedImports = {
              ...imports,
              [cleanupKey]: (callback: () => void) => {
                onCleanup(() => {
                  callback();
                  cleanup();
                });
              },
            };
            return (register: (page: unknown) => void) =>
              factory(observedImports)((page) => {
                registerPage(page);
                register(page);
              });
          });
        },
      });
    };
  }
  const manager = document.querySelector("main");
  if (!manager) throw new Error("Expected manager outlet");
  const outlet = manager;
  let status = "approval-required";
  const row = {
    id: "mod",
    version: "1",
    rowKey: "local:folder|mod",
    source: { kind: "local", folder: "folder" },
  };
  let inventory: (typeof row)[] = [];
  let pendingList: Promise<void> | undefined;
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
        return {
          handle: "row",
          revision: 0,
          pairing: null,
          script,
          ...(style ? { style } : {}),
          unavailable: [],
          treasury: "not-declared" as const,
        };
      default:
        return true;
    }
  });
  runInNewContext(preload.snippets["preload-desktop"] ?? "", {
    contextBridge: {
      exposeInMainWorld: (key: string, api: unknown) => {
        Reflect.set(window, key, api);
      },
    },
    process: preloadProcess,
    ipcRenderer: { sendSync, invoke, on: vi.fn(), removeListener: vi.fn() },
  });
  const component = vi.fn(() => "Admitted page");
  const captureImports = vi.fn<(imports: Record<string, unknown>) => void>();
  const clear = { clear: vi.fn(), release: vi.fn(), flush: vi.fn() };
  Object.assign(window, {
    component,
    captureImports,
    A: () => outlet,
    T: clear,
    q: clear,
    R: clear,
    C: clear,
    e: { classList: { add: vi.fn() } },
  });
  const shell = window.eval(`
  let c=false, h="manage";
  ${renderer.snippets["renderer-manager"]}}
  ${bootstrapSelectors.find(({ id }) => id === "renderer-manager-close")?.literal}
  ${renderer.snippets["renderer-manager-close"]} C.flush(); }}
  function te() { ie(undefined); }
  function re() { te(); }
  re();
  ${renderer.snippets["renderer-shell"]}window.__geo={};
  ({ open() { c=true; }, select: ie, close: Ie });
`) as { open(): void; select(selection: typeof row): void; close(): void };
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
      outlet.querySelector("button")?.click();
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
  outlet.querySelector("button")?.click();
  expect(invoke).toHaveBeenCalledWith("geomodforge:runtime:approve", "row");
  status = "admitted";
  shell.select(row);
  if (qualification) {
    await vi.waitFor(() =>
      expect(outlet.firstElementChild?.querySelector("div")?.shadowRoot).toBeTruthy(),
    );
    const shadow = outlet.firstElementChild?.querySelector("div")?.shadowRoot;
    if (!shadow) throw new Error("Expected qualification shadow root.");
    const cssLink = shadow.querySelector("link");
    expect(cssLink?.href).toBe(style);
    if (style) {
      expect(qualification.style?.toString()).toMatch(/color: rgb\(11, 44, 77\)/);
      cssLink?.dispatchEvent(new window.Event("load"));
    } else {
      expect(cssLink).toBeNull();
    }
    await vi.waitFor(() =>
      expect(shadow.querySelector("h3")?.textContent).toBe("Qualification Panel"),
    );
    expect(shadow.querySelectorAll(".qualification-panel")).toHaveLength(1);
    const button = shadow.querySelector<HTMLButtonElement>('[aria-label="Counter"]');
    expect(button?.textContent).toBe("0");
    button?.click();
    await vi.waitFor(() => expect(button?.textContent).toBe("1"));
    expect(registerPage).toHaveBeenCalledOnce();
  }
  await vi.waitFor(() => expect(captureImports).toHaveBeenCalledOnce());
  const hostImports = captureImports.mock.calls[0]?.[0] ?? {};
  expect(Object.keys(hostImports)).toEqual(
    imports.map(({ hostKey }: { hostKey: string }) => hostKey),
  );
  const { solid, web } = rendererLinkage.specifiers;
  expect(hostImports[`${solid}:For`]).toBeTypeOf("function");
  expect(hostImports[`${solid}:For`]).toBe(hostImports[`${web}:For`]);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "geomodforge:runtime:mount",
      "row",
      null,
      0,
      script,
      "applied",
    ),
  );
  if (!qualification) expect(component).toHaveBeenCalledOnce();
  expect(loadRole).toHaveBeenCalledExactlyOnceWith(script);
  if (qualification) expect(cleanup).not.toHaveBeenCalled();
  const panel = outlet.firstChild;
  shell.select(row);
  await vi.waitFor(() =>
    expect(invoke.mock.calls.filter(([name]) => name.endsWith(":list"))).toHaveLength(7),
  );
  expect(outlet.firstChild).toBe(panel);
  if (!qualification) expect(component).toHaveBeenCalledOnce();
  if (qualification) {
    const counter =
      panel instanceof window.Element
        ? panel
            .querySelector("div")
            ?.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Counter"]')
        : undefined;
    expect(counter).toBeTruthy();
    const dispatch = vi.spyOn(document, "dispatchEvent");
    counter?.click();
    const stimulus = dispatch.mock.calls.at(-1)?.[0];
    if (!stimulus) throw new Error("Expected qualification stimulus.");
    const response = fixtureLog.mock.calls.at(-1);
    const countAfterClick = fixtureLog.mock.calls.length;
    document.dispatchEvent(new window.Event(stimulus.type));
    expect(fixtureLog.mock.calls).toHaveLength(countAfterClick + 1);
    expect(fixtureLog.mock.calls.at(-1)).toEqual(response);
    if (qualification.retainStimulus) {
      const remove = document.removeEventListener.bind(document);
      vi.spyOn(document, "removeEventListener").mockImplementation((type, handler, options) => {
        if (type !== stimulus.type) remove(type, handler, options);
      });
    }
    shell.close();
    expect(outlet.firstChild).toBeNull();
    expect(cleanup).toHaveBeenCalledOnce();
    const countAfterRetirement = fixtureLog.mock.calls.length;
    document.dispatchEvent(new window.Event(stimulus.type));
    const staleResponses = fixtureLog.mock.calls.slice(countAfterRetirement);
    expect(staleResponses).toEqual(qualification.retainStimulus ? [response] : []);
    expect(invoke).toHaveBeenCalledWith("geomodforge:runtime:unsubscribe", "subscription");
    return;
  }
  await expectCopyHasNoPanel();
  expect(invoke).not.toHaveBeenCalledWith("geomodforge:runtime:withdraw", "row");
  expect(loadRole).toHaveBeenCalledOnce();
  shell.select(row);
  await vi.waitFor(() =>
    expect(outlet.firstChild?.firstChild?.textContent).toBe("Withdraw Geo ModForge page approval"),
  );
  outlet.querySelector("button")?.click();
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

function exerciseWorkerLedger(worker: output) {
  const player = { key: "player" };
  const sim = { finance: { sequence: 17 }, campaignIntegrity: { usedCheatIds: ["mod:utility"] } };
  const record = { id: "utility", version: "1.0.0", phase: "command" };
  const state = { id: "state", cashAccountId: "cash", fundingNeedLiabilityAccountId: "funding" };
  const common = {
    ownerType: "treasury",
    ownerId: state.id,
    countryKey: player.key,
    currencyCode: "USD",
    closed: false,
  };
  const cash = { ...common, id: "cash", normal: "debit", kind: "treasury_cash", balanceBn: 1 };
  const revenue = {
    ...common,
    id: "revenue",
    normal: "credit",
    kind: "treasury_revenue",
    balanceBn: 3,
  };
  const funding = {
    ...common,
    id: "funding",
    normal: "credit",
    kind: "treasury_funding_need",
    balanceBn: 0,
  };
  const connectionId = "640ddd78-68df-4f1b-bf91-324816808d74";
  const data = {
    "@geomodforge/launch-grant": JSON.stringify({
      modId: record.id,
      modVersion: record.version,
      capability: "treasury",
      connectionId,
    }),
  };
  const host = { sim, sessionId: 22, sessionEpoch: 1 };
  const input = [connectionId, "22", 1, "request"];
  let behavior = "normal";
  function checkHandle(nativeSim: unknown, nativePlayer: unknown) {
    expect(nativeSim).toBe(sim);
    expect(nativePlayer).toBe(player);
  }
  const afterCash = vi.fn((nativeSim, nativePlayer) => {
    checkHandle(nativeSim, nativePlayer);
    return cash.balanceBn;
  });
  const afterRevenue = vi.fn((nativeSim, nativePlayer, kind, purpose) => {
    checkHandle(nativeSim, nativePlayer);
    expect([kind, purpose]).toEqual(["revenue", "geomodforge"]);
    if (behavior === "membership-loss") sim.campaignIntegrity.usedCheatIds.length = 0;
    return revenue;
  });
  const post = vi.fn((nativeSim, nativePlayer, amountBn, { kind, purposeId, refs }) => {
    checkHandle(nativeSim, nativePlayer);
    expect({ kind, purposeId, refs }).toEqual({
      kind: "geomodforge_treasury_credit",
      purposeId: "geomodforge",
      refs: { modId: record.id, requestId: "request" },
    });
    if (behavior === "throw") throw new Error("native post interrupted");
    cash.balanceBn += amountBn;
    revenue.balanceBn += amountBn;
    return {
      ok: true,
      amountBn,
      transaction: {
        id: "tx",
        sequence: ++sim.finance.sequence,
        kind,
        refs: {
          ...refs,
          countryKey: player.key,
          purposeId: behavior === "wrong-refs" ? "other" : purposeId,
        },
        entries: [
          { accountId: "cash", debitBn: amountBn },
          { accountId: "revenue", creditBn: amountBn },
          { accountId: "deposit-liability", debitBn: amountBn },
          { accountId: "reserve", creditBn: amountBn },
        ],
      },
    };
  });
  const dispatch = runInNewContext(
    `var ${worker.snippets["worker-entry"]}unused;
    __geomodforge_workerBoot.boot(host,()=>{});
    __geomodforge_workerBoot.enroll(host.sim, record, { modId: record.id, version: record.version, data });
    const facet = __geomodforge_workerBoot.treasuryApi(host.sim, record).geomodforgeTreasury;
    ((operation,args)=>{
      const e = host.sim;
      const o = "geomodforge_treasury_" + operation;
      const n = { rules: operation === "credit", fn: facet[operation] };
      const A = Object.assign(record,{sandbox:{call:(fn,params)=>fn(...params)}});
      const t = { args };
      const i = args;
      ${worker.snippets["worker-command"]}
      return ${worker.snippets["worker-command-invoke"]};
    })`,
    {
      host,
      record,
      data,
      process: workerProcess,
      V: (nativeSim: unknown) => {
        expect(nativeSim).toBe(sim);
        return player;
      },
      Id: (nativeSim: unknown, nativePlayer: unknown) => {
        checkHandle(nativeSim, nativePlayer);
        return state;
      },
      b3: (nativeSim: unknown, nativePlayer: unknown, id: string) => {
        checkHandle(nativeSim, nativePlayer);
        return id === "cash" ? cash : id === "funding" ? funding : null;
      },
      v9: afterRevenue,
      La: afterCash,
      LA: (nativeSim: unknown, nativePlayer: unknown) => {
        checkHandle(nativeSim, nativePlayer);
        return funding.balanceBn;
      },
      Ee: (amount: number) => Math.round(amount * 1e8),
      Ze: (units: number) => units / 1e8,
      Yi: (amount: number) => Number.isFinite(amount) && amount >= 0,
      v3: post,
    },
  );

  expect(dispatch("read", input).outcome).toEqual({ kind: "ok", value: { balanceBn: 1 } });
  expect(post).not.toHaveBeenCalled();
  for (const [variant, expected, posts, reads] of [
    ["normal", { kind: "ok", value: { beforeBn: 1, afterBn: 2 } }, 1, 2],
    ["membership-loss", { kind: "issue", reason: "credit-rejected" }, 0, 1],
    ["wrong-refs", { kind: "issue", reason: "outcome-unknown" }, 1, 2],
    ["throw", { kind: "issue", reason: "outcome-unknown" }, 1, 1],
  ] as const) {
    behavior = variant;
    cash.balanceBn = 1;
    revenue.balanceBn = 3;
    sim.finance.sequence = 17;
    sim.campaignIntegrity.usedCheatIds = ["mod:utility"];
    post.mockClear();
    afterCash.mockClear();
    afterRevenue.mockClear();
    const result = dispatch("credit", [...input, 1]);
    const reply = result.data?.json ? JSON.parse(result.data.json) : result;
    expect(reply.outcome).toEqual(expected);
    expect(post).toHaveBeenCalledTimes(posts);
    expect(afterCash).toHaveBeenCalledTimes(reads);
    expect(afterRevenue).toHaveBeenCalledTimes(reads);
  }
}

test("bound builds preserve startup, manager folder identity and worker construction", async ({
  onTestFinished,
}) => {
  const scratch = await mkdtemp(join(tmpdir(), "geomodforge-runtime-"));
  // Vitest can finish a timed-out test before its asynchronous body unwinds.
  const cleanup = () => rm(scratch, { recursive: true, force: true });
  onTestFinished(cleanup);
  try {
    const packPath = join(scratch, "pack.json");
    const reportPath = join(scratch, "report.json");
    const key = createBindingKey();
    const available = { kind: "available" };
    const unavailable = { kind: "unavailable", diagnostic: { code: "binding/anchor-missing" } };
    async function build(pack: unknown, report: unknown, nodeOptions: string[] = []) {
      await writeFile(packPath, JSON.stringify(pack));
      await writeFile(reportPath, JSON.stringify(report));
      return spawnSync(
        process.execPath,
        [
          ...nodeOptions,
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
    const helpers = helperMembers
      .map((member) => ({
        path: macUnpackedPrefix + member,
        fingerprint: { sizeBytes: 10, sha256: "a".repeat(64) },
      }))
      .sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
    for (const complete of [false, true]) {
      const pack = {
        key,
        boot,
        capabilities: complete
          ? {
              treasury: {
                ...group(treasurySelectors),
                workerLedger: macWorkerLedger,
                unpackedEvidence: helpers,
              },
            }
          : {},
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
      for (const [index, output] of outputs.entries()) {
        expect(output.label).toEqual({ key, realm: realms[index] });
        expect(output.receipt).toEqual({
          packSha256: createHash("sha256").update(canonicalJson(pack)).digest("hex"),
          treasury: report.capabilities.treasury.kind,
          runtimeVersion: "0.0.0",
          implementedSdkVersion: "0.1.0",
          helpers: complete ? helpers : [],
        });
      }
      let emitted:
        | {
            root: string;
            native: { id: string; version: string; script: string; data: Record<string, string> };
            descriptor: string;
            workerSource: string;
          }
        | undefined;
      if (complete) {
        const manifest = join(scratch, rendererLinkage.directory, rendererLinkage.manifest);
        for (const withCss of [true, false]) {
          const root = join(scratch, withCss ? "qualification" : "qualification-no-css");
          const built = spawnSync(
            process.execPath,
            [
              qualificationRunner,
              scratch,
              root,
              ...(withCss ? [] : [qualificationRunnerOption.secondOwner]),
            ],
            { encoding: "utf8" },
          );
          expect(built.status, built.stderr).toBe(0);
          const script = await readFile(join(root, rendererRoleRows.script.path));
          const native = JSON.parse(await readFile(join(root, nativePackage.manifest), "utf8"));
          if (withCss) {
            emitted = {
              root,
              native,
              descriptor: await readFile(join(root, native.data[reservedDescriptorKey]), "utf8"),
              workerSource: await readFile(join(root, native.script), "utf8"),
            };
            await exerciseManager(preload, renderer, manifest, {
              script,
              style: await readFile(join(root, rendererRoleRows.style.path)),
            });
          } else {
            expect(native.id).not.toBe(emitted?.native.id);
            expect(await readFile(join(root, native.script), "utf8")).toBe(emitted?.workerSource);
            await exerciseManager(preload, renderer, manifest, { script });
            await exerciseManager(preload, renderer, manifest, { script, retainStimulus: true });
          }
        }
      }
      if (!complete) {
        const preload = `import { readFileSync } from "node:fs";
          import { registerHooks } from "node:module";
          registerHooks({
            load(url, context, nextLoad) {
              if (!url.endsWith("/scripts/build-runtime.ts")) return nextLoad(url, context);
              const source = readFileSync(new URL(url), "utf8");
              const changed = source.replace('userData: "userData"', 'userData: "fixtureProfile"');
              if (source === changed) throw new Error("Expected the native profile operand");
              return { format: "module-typescript", source: changed, shortCircuit: true };
            },
          });`;
        const rebuilt = await build(pack, report, [
          "--import",
          `data:text/javascript,${encodeURIComponent(preload)}`,
        ]);
        expect(rebuilt.status, rebuilt.stderr).toBe(0);
        const changed = await readOutput(join(scratch, "main.json"));
        expect(main.snippets[bindingSlot.mainModSnapshot]).toContain("app.getPath('userData')");
        expect(changed.snippets[bindingSlot.mainModSnapshot]).toContain(
          "app.getPath('fixtureProfile')",
        );
      }
      if (complete && pack.capabilities.treasury) {
        const changed = structuredClone(pack);
        const helper = changed.capabilities.treasury?.unpackedEvidence[0];
        if (!helper) throw new Error("Expected helper");
        helper.fingerprint.sha256 = "b".repeat(64);
        const rebuilt = await build(changed, report);
        expect(rebuilt.status, rebuilt.stderr).toBe(0);
        const stamped = (await readOutput(join(scratch, "preload.json"))).receipt;
        expect(stamped?.helpers[0]).toEqual(helper);
        expect(stamped?.packSha256).toBe(
          createHash("sha256").update(canonicalJson(changed)).digest("hex"),
        );
        expect(stamped?.packSha256).not.toBe(preload.receipt?.packSha256);
      }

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
      expect(main.code).toMatch(/\.protocol\.handle\(rendererProtocol\.scheme,/);
      expect(main.code).toMatch(/\.protocol\.unhandle\(rendererProtocol\.scheme\)/);

      expect(renderer.snippets["script-csp"]).toBe("script-src 'self' geomodforge://ui");
      expect(renderer.snippets["style-csp"]).toBe("style-src 'self' geomodforge://ui");

      const installed = vi.fn();
      runInNewContext(preload.snippets["preload-desktop"] ?? "", {
        contextBridge: { exposeInMainWorld: installed },
        ipcRenderer: { sendSync },
        process: preloadProcess,
      });
      expect(installed).toHaveBeenCalledWith(
        "geomodforge",
        expect.objectContaining({ list: expect.any(Function) }),
      );
      await exerciseManager(
        preload,
        renderer,
        new URL(
          `../../dist/${rendererLinkage.directory}/${rendererLinkage.manifest}`,
          import.meta.url,
        ),
      );
      const shell = renderer.snippets["renderer-shell"];
      const publish = renderer.snippets["renderer-promotion"];
      const window = {
        [launchCarrier.bridge]: rendererDecision,
        document: {},
        addEventListener: vi.fn(),
        geomodforge: {
          list: async () => [{ handle: "handle", id: "mod" }],
          subscribe: async () => vi.fn(),
          view: async () => ({
            handle: "handle",
            pairing: null,
            revision: 0,
            script: "geomodforge://ui/fixture/ui.js",
          }),
          claim: async () => true,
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
        { window: Object.assign(window, { top: window }), AbortController, ygt: { attach } },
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
          process: workerProcess,
          mark: (stage: string) => trace.push(stage),
        },
      );
      expect(native).toBeDefined();
      expect(trace).toEqual(["self", "host"]);
      if (complete) exerciseWorkerLedger(worker);
      expect(Boolean(publish)).toBe(complete);
      expect(Boolean(worker.snippets[bindingSlot.workerEnrollment])).toBe(complete);
      const scannerRead = main.snippets["main-scanner-read"];
      const scannerSource = main.snippets["main-scanner-source"];
      expect(Boolean(scannerRead && scannerSource)).toBe(complete);
      if (scannerRead && scannerSource) {
        const scan = runInNewContext(
          `(async (entry, manifest, context, decode) => {
            let text;
            ${scannerRead} catch (error) { throw error; }
            const digestInput = text;
            const result = {};
            ${scannerSource}
            return [digestInput, result.script.source];
          })`,
        );
        const readFile = vi.fn(async () => Buffer.from("\uFEFFsample"));
        const decode = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        const entry = { file: "worker.js", limit: 100 };
        await expect(
          scan(entry, { data: { "geomodforge-package": "package.json" } }, { readFile }, decode),
        ).resolves.toEqual(["sample", "\uFEFFsample"]);
        expect(readFile).toHaveBeenCalledExactlyOnceWith("worker.js", 100);
        await expect(scan(entry, {}, { readFile }, decode)).resolves.toEqual(["sample", "sample"]);
      }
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
          { process: workerProcess, Bhr: vi.fn(), $Ft: vi.fn(), EQo: () => ({}) },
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
          source: await readFile(join(scratch, "linkage/v1/worker.js"), "utf8"),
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
      const issued = emitted && {
        modId: emitted.native.id,
        version: emitted.native.version,
        file: emitted.native.script,
        source: emitted.workerSource,
        data: { [reservedDescriptorKey]: emitted.descriptor },
      };
      if (issued) records[1] = issued;
      const source = { kind: "local", folder: "folder" };
      const ordinary = records[0];
      if (!ordinary) throw new Error("Missing ordinary fixture");
      const last = { ...ordinary, modId: "last" };
      const transactionId = `${durableRecord.prefix}test`;
      for (const { scripts, fallback, tampered, orphan } of [
        { scripts: [...records, last], fallback: false },
        { scripts: [...records, last], fallback: true },
        { scripts: [...records, last], fallback: false, orphan: true },
        { scripts: [], fallback: false },
        ...(issued
          ? [
              {
                scripts: [ordinary, { ...issued, source: `${issued.source}\n` }, last],
                fallback: false,
                tampered: true,
              },
            ]
          : []),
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
                root: emitted && modId === emitted.native.id ? emitted.root : modId,
                rowKey: `local:folder|${modId}`,
                source,
                manifest:
                  emitted && modId === emitted.native.id
                    ? emitted.native
                    : {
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
        const ipc = {
          on: (_channel: string, receive: unknown) => {
            ipc.receive = receive;
          },
          receive: undefined as unknown,
          handle: vi.fn(),
          removeListener: vi.fn(),
        };
        const ready = await runInNewContext(
          `(async()=>{let modScripts, desktopReady=false, calls=0;
          const path = require("node:path"), __dirname = "/main";
          const ipcMain = require("electron").ipcMain;
          const frame = { url: "file:///renderer/index.html" };
          const session = { webRequest: { onBeforeRequest() {} }, protocol: { handle() {} } };
          const win = { webContents: { mainFrame: frame, session, on() {}, once() {} } };
          const createWindow=()=>{if (!desktopReady) throw Error('not ready'); calls++; mark('window');
            ${main.snippets[bindingSlot.mainGameWindow]}
          };
          const assets = modHost.snapshot.assets, images = new Map([["peer-image", 1], ["refused-image", 2]]);
          if (modHost.scripts.length) for (const [id, asset] of contributions) {
            ${main.snippets["main-presentation"]}
          }
          ${main.snippets["main-mod-snapshot"]}
          const supply = () => globalThis[${JSON.stringify(`${runtimeGlobalPrefix}main`)}]?.[${JSON.stringify(mainHookApi.supply)}]() ?? modScripts;
          const event = {sender: win.webContents, senderFrame: frame};
          ipcMain.receive(event);
          return { calls, ordinary: modScripts, supplied:supply(), images: [...images.keys()],
            rendererDecision: event.returnValue, workerDecision: process.env.${launchCarrier.environment} };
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
            process: { env: {}, execPath: "/specimen/game/Game.app/Contents/MacOS/Game" },
            TextDecoder,
            app: { getPath: () => "/profile" },
            require(name: string) {
              switch (name) {
                case "./mods/mod-files":
                  return {
                    readModFile: async (root: string, path: string, limit: number) => {
                      await Promise.resolve();
                      events.push(`${root}:${path}:${limit}`);
                      return emitted && root === emitted.root
                        ? readFile(join(root, path))
                        : Uint8Array.of(42);
                    },
                  };
                case "./mods/mod-manifest":
                  return { MOD_LIMITS: { scriptBytes: 100 } };
                case "node:crypto":
                  return {
                    randomUUID: () => {
                      if (fallback && events.includes("launch-id"))
                        throw new Error("Admission owner failed");
                      if (fallback) events.push("launch-id");
                      return launchDecision.launchId;
                    },
                    createHash: () => ({ update: () => ({ digest: () => journalSha256 }) }),
                  };
                case "node:fs":
                  return {
                    statSync: () => ({ dev: 1n, ino: 2n }),
                    realpathSync: (path: string) => path,
                    readdirSync: (path: string) =>
                      path.endsWith(transactionId)
                        ? [durableRecord.journal, durableRecord.receipt]
                        : path.endsWith(`${durableRecord.prefix}orphan`)
                          ? [durableRecord.receipt]
                          : [transactionId, ...(orphan ? [`${durableRecord.prefix}orphan`] : [])],
                    readFileSync: (path: string) =>
                      path.endsWith(durableRecord.journal)
                        ? Buffer.from(
                            JSON.stringify({
                              schemaVersion: durableRecord.schemaVersion,
                              state: durableRecord.prepared,
                              transactionId,
                              gameRoot: { path: "/specimen/game", dev: "1", ino: "2" },
                              adapter: durableRecord.adapter,
                              gameVersion: macBuild.gameVersion,
                              steamBuildId: macBuild.store.buildId,
                              runtimeVersion: "0.0.0",
                            }),
                          )
                        : path.endsWith(durableRecord.receipt)
                          ? Buffer.from(
                              JSON.stringify({
                                schemaVersion: durableRecord.schemaVersion,
                                state: durableRecord.committed,
                                transactionId,
                                journalSha256,
                              }),
                            )
                          : JSON.stringify([
                              JSON.stringify([
                                "/profile",
                                emitted?.root ?? "reserved",
                                emitted?.native.id ?? "reserved",
                                "1.0.0",
                              ]),
                            ]),
                  };
                case "node:fs/promises":
                  return { realpath: async (root: string) => root };
                case "node:path":
                  return { join, dirname };
                case "node:url":
                  return { pathToFileURL };
                case "electron":
                  return { ipcMain: ipc };

                default:
                  throw new Error(name);
              }
            },
          },
        );
        expect(ready.calls).toBe(1);
        expect(ready.rendererDecision).toEqual(JSON.parse(ready.workerDecision));
        expect(ready.rendererDecision.journalSha256).toBe(
          fallback || orphan ? null : journalSha256,
        );
        if (fallback) {
          const info = vi.fn();
          const denied = { decision: ready.rendererDecision, preload: rendererDecision.preload };
          const window = { [launchCarrier.bridge]: denied };
          Object.assign(window, { top: window });
          runInNewContext(`let app;${renderer.snippets[bindingSlot.rendererShell]}void 0;`, {
            window,
            console: { info },
          });
          runInNewContext(`var ${worker.snippets[bindingSlot.workerEntry]}unused;`, {
            process: { env: { [launchCarrier.environment]: ready.workerDecision } },
            console: { info },
          });
          expect(info.mock.calls.map(([, row]) => JSON.parse(row).attached)).toEqual([
            false,
            false,
          ]);
        }
        if (refused) {
          expect(modHost.snapshot.assets.flags).toEqual({
            shared: { modId: "peer", color: "blue" },
          });
          expect(modHost.snapshot.assets.modTexts).toEqual({});
          expect(modHost.snapshot.conflicts).toEqual([]);
          expect(ready.images).toEqual(["peer-image"]);
          expect(modHost.snapshot.mods.find(({ id }) => id === "refused")?.status).toBe("active");
        }
        expect(ready.ordinary).toEqual(scripts.length ? [ordinary, last] : []);
        const admitsIssued = issued && scripts.length && !fallback && !orphan && !tampered;
        expect(ready.supplied).toEqual(
          admitsIssued
            ? [
                ordinary,
                expect.objectContaining({ modId: issued.modId, source: issued.source }),
                last,
              ]
            : ready.ordinary,
        );
        const expectedRoles =
          !scripts.length || fallback || orphan || tampered
            ? []
            : emitted
              ? [rendererRoleRows.script, rendererRoleRows.style].map(
                  ({ path }) => `${emitted.root}:${path}:100`,
                )
              : ["reserved:geomodforge/ui.js:100"];
        expect(events).toEqual([...(fallback ? ["launch-id"] : []), ...expectedRoles, "window"]);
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
    const mismatchedLedger = structuredClone(macWorkerLedger);
    const changedLedger = {
      ...mismatchedLedger,
      fields: { ...mismatchedLedger.fields, player: { key: "other" } },
    };
    const wrongLedger = await build(
      {
        key,
        boot,
        capabilities: { treasury: { ...group(treasurySelectors), workerLedger: changedLedger } },
      },
      { ...report, capabilities: { treasury: available } },
    );
    expect(wrongLedger.status).toBe(1);
    expect(wrongLedger.stderr).toContain("complete pinned groups");
    const wrongOperation = boot.hooks.map((hook) =>
      hook.id === "main-mod-snapshot" ? { ...hook, operation: "insert", side: "before" } : hook,
    );
    expect(
      (await build({ ...pack, boot: { ...boot, hooks: wrongOperation } }, report)).status,
    ).toBe(1);
  } finally {
    await cleanup();
  }
}, 15_000);
