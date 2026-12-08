import { resolve } from "node:path";
import { rendererLinkage } from "@geomodforge/contracts";
import solid from "@solidjs/vite-plugin";
import { JSDOM, ResourceLoader, VirtualConsole } from "jsdom";
import { build, type Plugin, parseAst } from "vite";
import { beforeAll, expect, test, vi } from "vitest";
import { createLinkage } from "../build/linkage/linkage.ts";
import type { openFeed } from "../src/main/resource-host/dev-pairing.js";
import { resourceHost } from "../src/main/resource-host/resource-host.js";
import {
  generationEvent,
  type generationNotice,
  type hostBridge,
  type roleView,
} from "../src/shared/generation-wire.js";
import type { roleBytes } from "../src/shared/launch-record.js";

let harness: string;
let compiled: string;
let linkedImports: Awaited<ReturnType<typeof createLinkage>>["manifest"]["imports"];
const ledgerAttribute = "data-ledger" as const;
const loader = resolve("packages/runtime/src/renderer/generation-loader/classic-script.ts");
const generation = resolve("packages/runtime/src/renderer/mount/generation.ts");
const pageLoader = resolve("packages/runtime/src/renderer/mount/page-loader.ts");

async function bundle(
  id: string,
  source: string,
  { external, plugins = [] }: { external?: (id: string) => boolean; plugins?: Plugin[] } = {},
) {
  const result = await build({
    configFile: false,
    mode: "production",
    resolve: { conditions: ["module", "browser", "production"] },
    logLevel: "silent",
    plugins: [
      ...plugins,
      {
        name: "fixture",
        resolveId: (name) => (name === id ? id : undefined),
        load: (name) => (name === id ? source : undefined),
      },
      ...(external ? [solid({ compiler: "native", solid: { generate: "dom" } })] : []),
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry: id, formats: [external ? "es" : "iife"], name: "fixture" },
      rolldownOptions: external ? { external } : {},
    },
  });
  if (!Array.isArray(result)) throw new Error("Expected fixture build output");
  const chunk = result[0]?.output[0];
  if (chunk?.type !== "chunk") throw new Error("Expected fixture chunk");
  return chunk.code;
}

beforeAll(async () => {
  const { manifest, rendererPlugin } = await createLinkage("1.0.0", []);
  linkedImports = manifest.imports;
  [harness, compiled] = await Promise.all([
    bundle(
      resolve("packages/runtime/geomodforge-dom.ts"),
      `
      import { classicScript } from ${JSON.stringify(loader)};
      import { loadPage } from ${JSON.stringify(pageLoader)};
      import { generationMount } from ${JSON.stringify(generation)};
      import { hostImports } from ${JSON.stringify(resolve("packages/runtime/src/renderer/generation-loader/solid-imports.ts"))};
      const load = classicScript(window, hostImports);
      globalThis.stage = (view, signal) => loadPage(document.body, view, load, {}, signal);
      globalThis.controller = (bridge, showRetry) =>
        generationMount(bridge, () => true, "row", globalThis.stage, showRetry);
    `,
      { plugins: [rendererPlugin] },
    ),
    bundle(
      resolve("packages/runtime/geomodforge-page.tsx"),
      `
      import { createSignal, For, onCleanup } from "${rendererLinkage.specifiers.solid}";
      export function TreasuryPage() {
        const [count, setCount] = createSignal(0);
        onCleanup(() => globalThis.cleaned++);
        const buttonProps = { [${JSON.stringify(ledgerAttribute)}]: "cash" };
        return <section><For each={[buttonProps]}>{props =>
          <button {...props} onClick={() => setCount(count() + 1)}>{count()}</button>
        }</For></section>;
      }
    `,
      {
        external: (id) =>
          Object.values(rendererLinkage.specifiers).some(
            (root) => id === root || id.startsWith(`${root}/`),
          ),
      },
    ),
  ]);
});

function classic(
  extra = "",
  registration = "register({ title: 'Treasury', component: TreasuryPage });",
  source = compiled,
) {
  let body = "";
  let cursor = 0;
  for (const node of parseAst(source).body) {
    if (node.type !== "ImportDeclaration" && node.type !== "ExportNamedDeclaration") continue;
    body += source.slice(cursor, node.start);
    if (node.type === "ImportDeclaration") {
      const specifier = String(node.source.value);
      if (!node.specifiers.length) throw new Error(`Unsupported import: ${specifier}`);
      for (const binding of node.specifiers) {
        if (binding.type !== "ImportSpecifier") throw new Error(`Unsupported import: ${specifier}`);
        const name =
          binding.imported.type === "Identifier"
            ? binding.imported.name
            : String(binding.imported.value);
        const hostKey = rendererLinkage.resolveImport(linkedImports, specifier, name);
        body += `const ${binding.local.name} = imports[${JSON.stringify(hostKey)}];\n`;
      }
    }
    cursor = node.end;
  }
  body += source.slice(cursor);
  return `globalThis.${rendererLinkage.broker}(document.currentScript, imports => {
    ${body}
    return register => { ${registration} };
  }); ${extra}`;
}

function fixture(script: string | ((url: string) => Uint8Array | undefined)) {
  const url = "geomodforge://ui/test/ui.js";
  class Resources extends ResourceLoader {
    override fetch(path: string): ReturnType<ResourceLoader["fetch"]> {
      const bytes =
        typeof script === "function"
          ? script(path)
          : path === url
            ? Buffer.from(script)
            : undefined;
      return bytes ? Object.assign(Promise.resolve(Buffer.from(bytes)), { abort() {} }) : null;
    }
  }
  const dom = new JSDOM("<body></body>", {
    resources: new Resources(),
    runScripts: "dangerously",
    virtualConsole: new VirtualConsole(),
  });
  dom.window.cleaned = 0;
  dom.window.eval(harness);
  return {
    window: dom.window,
    stage: (style?: string, signal = new AbortController().signal) =>
      dom.window.stage({ script: url, style }, signal) as Promise<{
        mount(): () => void;
        discard(): void;
      }>,
  };
}

test("the production author transform emits For, spread and createComponent, and linking rejects unsupported imports", () => {
  for (const name of ["For", "spread", "createComponent"])
    expect(compiled).toMatch(new RegExp(`import \\{[^}]*\\b${name}\\b`));
  const root = rendererLinkage.specifiers.solid;
  for (const [specifier, name] of [
    [`${root}/internal`, "sharedConfig"],
    [root, "missingExport"],
  ] as const) {
    expect(() =>
      classic("", undefined, `import { ${name} } from "${specifier}";\n${compiled}`),
    ).toThrow(`Unsupported import: ${specifier}:${name}`);
  }
});

test.each([false, true])("mounts the emitted classic page with CSS %s", async (withCss) => {
  const { window, stage } = fixture(classic());
  try {
    const staged = stage(withCss ? "geomodforge://ui/test/styles.css" : undefined);
    const host = window.document.body.firstElementChild as HTMLElement;
    expect(host.hidden).toBe(true);
    const shadow = host.shadowRoot;
    if (!shadow) throw new Error("Expected shadow root");
    const css = shadow.querySelector("link");
    expect(Boolean(css)).toBe(withCss);
    css?.dispatchEvent(new window.Event("load"));
    const loaded = await staged;
    const dispose = loaded.mount();
    expect(shadow.querySelector("h3")?.textContent).toBe("Treasury");
    const button = shadow.querySelector("button");
    if (!button) throw new Error("Expected button");
    expect(button.dataset.ledger).toBe("cash");
    expect(button.textContent).toBe("0");
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe("1"));
    dispose();
    expect(window.cleaned).toBe(1);
    expect(window.document.body.children).toHaveLength(0);
  } finally {
    window.close();
  }
});

test.each([
  ["evaluation", () => classic("throw new Error('evaluation');")],
  [
    "caught duplicate",
    () =>
      classic(
        "",
        "register({ title: 'Treasury', component: TreasuryPage }); try { register({ title: 'Again', component: TreasuryPage }); } catch {}",
      ),
  ],
  [
    "late registration",
    () =>
      classic(
        "",
        "queueMicrotask(() => { try { register({ title: 'Too late', component: TreasuryPage }); } catch {} });",
      ),
  ],
])("rejects %s", async (_, script) => {
  const { window, stage } = fixture(script());
  try {
    await expect(stage()).rejects.toThrow();
    expect(window.document.body.children).toHaveLength(0);
  } finally {
    window.close();
  }
});

test("rejects stale and foreign script registration and cleans up aborted staging", async () => {
  const { window, stage } = fixture(classic());
  try {
    const frame = window.document.createElement("iframe");
    window.document.body.append(frame);
    const foreign = frame.contentDocument?.createElement("script");
    expect(() => window.__geomodforgeRegisterV1(foreign, () => {})).toThrow(/Foreign/);
    const abort = new AbortController();
    const staged = stage("geomodforge://ui/test/styles.css", abort.signal);
    const element = window.document.head.querySelector("script");
    abort.abort();
    await expect(staged).rejects.toThrow(/aborted/);
    expect(window.document.head.querySelector("script")).toBeNull();
    expect(() => window.__geomodforgeRegisterV1(element, () => {})).toThrow();
    expect(window.document.body.children).toHaveLength(1);
  } finally {
    window.close();
  }
});

test("keeps the applied page on stage rejection and retries throwing bytes with fresh leases", async () => {
  const scope = { profile: "profile", folder: "folder", id: "mod", version: "1.0.0" };
  const bytes = (script: string, style = false): roleBytes => {
    const roles = new Map<Parameters<roleBytes["get"]>[0], Uint8Array>();
    roles.set("renderer-entry", Buffer.from(script));
    if (style) roles.set("renderer-style", Buffer.from("button { color: green; }"));
    return roles;
  };
  let lease = 0;
  const openFeed = vi.fn<openFeed>(() => vi.fn());
  const host = resourceHost(
    [
      {
        public: {
          handle: "row",
          id: "mod",
          version: "1.0.0",
          rowKey: "local:folder|mod",
          status: "admitted",
        },
        scope,
        view: {
          scope,
          baseline: "baseline",
          roles: bytes(classic()),
          unavailable: [],
          treasury: "not-declared",
        },
      },
    ],
    {
      newId: () => `lease-${++lease}`,
      confirm: async () => true,
      persist: vi.fn(),
      withdraw: vi.fn(),
      openFeed,
    },
  );
  const { window } = fixture((url) => host.serve({ method: "GET", url })?.bytes);
  let application: Promise<boolean> | undefined;
  let notice: generationNotice | undefined;
  let retry: (() => Promise<void>) | undefined;
  const document = {
    current: () => true,
    send: (_subscription: string, value: generationNotice) => {
      notice = value;
      if (value.kind === generationEvent.publication) application = controller.apply(value.view);
      if (value.kind === generationEvent.detached) controller.detach();
    },
  };
  let pauseAck: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  const wire: Pick<hostBridge, "claim" | "mount" | "retry"> = {
    claim: async (...args) => (await host.invoke(document, "claim", args)) === true,
    mount: async (...args) => {
      await pauseAck?.promise;
      return (await host.invoke(document, "mount", args)) === true;
    },
    retry: async (...args) => (await host.invoke(document, "retry", args)) as roleView | null,
  };
  const controller = window.controller(wire, (callback?: () => Promise<void>) => {
    retry = callback;
  }) as {
    apply(view: roleView): Promise<boolean>;
    close(): void;
    detach(): void;
  };
  const active = () => window.document.body.firstElementChild?.shadowRoot;
  function stagedCss() {
    const link = window.document.body.lastElementChild?.shadowRoot?.querySelector("link");
    if (!link) throw new Error("Stylesheet was not staged");
    link.dispatchEvent(new window.Event("load"));
  }
  try {
    await host.invoke(document, "subscribe", ["row"]);
    const initial = (await host.invoke(document, "view", ["row"])) as roleView;
    await expect(controller.apply(initial)).resolves.toBe(true);
    const button = active()?.querySelector("button");
    if (!button) throw new Error("Expected applied button");
    await host.invoke(document, "pair", ["row"]);
    const [invitation, publish] = openFeed.mock.calls[0] ?? [];
    if (!invitation || !publish) throw new Error("Expected invitation");
    await publish(async () => ({
      ...invitation,
      revision: 1,
      roles: bytes(classic("throw Error('stage');"), true),
    }));
    const rejected = notice?.view;
    if (!rejected?.style) throw new Error("Expected staged CSS lease");
    stagedCss();
    await expect(application).resolves.toBe(false);
    for (const url of [rejected.script, rejected.style])
      expect(host.serve({ method: "GET", url })).toBeUndefined();
    button.click();
    await vi.waitFor(() => expect(button.textContent).toBe("1"));
    expect(window.cleaned).toBe(0);

    const throwing = classic(
      "",
      `register({ title: 'Treasury', component: () => {
      const handler = () => globalThis.heard = (globalThis.heard || 0) + 1;
      window.addEventListener("probe", handler);
      onCleanup(() => { window.removeEventListener("probe", handler); globalThis.cleaned++; });
      if (!globalThis.thrown) { globalThis.thrown = true; throw Error("first mount"); }
      return TreasuryPage();
    } });`,
    );
    await publish(async () => ({ ...invitation, revision: 2, roles: bytes(throwing, true) }));
    const failed = notice?.view;
    if (!failed?.style) throw new Error("Expected failed CSS lease");
    stagedCss();
    await expect(application).resolves.toBe(false);
    expect(window.cleaned).toBe(2);
    expect(active()).toBeUndefined();
    window.dispatchEvent(new window.Event("probe"));
    expect(window.heard).toBeUndefined();
    for (const url of [initial.script, failed.script, failed.style])
      expect(host.serve({ method: "GET", url })).toBeUndefined();

    if (!retry) throw new Error("Expected retry");
    const recovery = retry();
    await vi.waitFor(stagedCss);
    await recovery;
    const fresh = (await host.invoke(document, "view", ["row"])) as roleView;
    expect(fresh).toMatchObject({ revision: 2 });
    expect(fresh.script).not.toBe(failed.script);
    expect(fresh.style).not.toBe(failed.style);
    const recoveredButton = active()?.querySelector("button");
    expect(recoveredButton?.textContent).toBe("0");
    window.dispatchEvent(new window.Event("probe"));
    expect(window.heard).toBe(1);
    pauseAck = Promise.withResolvers<void>();
    await publish(async () => ({ ...invitation, revision: 3, roles: bytes(classic(), true) }));
    const replacement = notice?.view;
    if (!replacement?.style) throw new Error("Expected replacement CSS lease");
    stagedCss();
    await vi.waitFor(() => expect(window.cleaned).toBe(4));
    await expect(host.invoke(document, "detach", ["row"])).resolves.toBe(true);
    expect(notice?.view).toEqual(replacement);
    for (const url of [fresh.script, fresh.style, replacement.script, replacement.style])
      expect(host.serve({ method: "GET", url: String(url) })).toBeDefined();
    pauseAck.resolve();
    await expect(application).resolves.toBe(true);
    expect(notice?.kind).toBe(generationEvent.detached);
    expect(recoveredButton?.isConnected).toBe(false);
    const replacementButton = active()?.querySelector("button");
    if (!replacementButton) throw new Error("Expected replacement button");
    replacementButton.click();
    await vi.waitFor(() => expect(replacementButton.textContent).toBe("1"));
    for (const url of [fresh.script, fresh.style])
      expect(host.serve({ method: "GET", url: String(url) })).toBeUndefined();
    for (const url of [replacement.script, replacement.style])
      expect(host.serve({ method: "GET", url })).toBeDefined();
    controller.close();
    host.forget(document);
    expect(window.cleaned).toBe(5);
    expect(window.document.body.children).toHaveLength(0);
    window.dispatchEvent(new window.Event("probe"));
    expect(window.heard).toBe(1);
    expect(host.serve({ method: "GET", url: replacement.script })).toBeUndefined();
  } finally {
    controller.close();
    host.forget(document);
    window.close();
  }
});
