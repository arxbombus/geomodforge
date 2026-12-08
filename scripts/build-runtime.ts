import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { bootstrapSelectors, createBindingKey, treasurySelectors } from "@geomodforge/bindings";
import {
  type bindingGroup,
  type bindingPack,
  type bindingReport,
  type realmOutputLabel,
  rendererLinkage,
  reservedDescriptorKey,
  runtimeRealms,
} from "@geomodforge/contracts";
import { build, type UserConfig } from "tsdown";
import { createLinkage } from "../packages/runtime/build/linkage/linkage.ts";

const key = createBindingKey();

function complete(group: bindingGroup | undefined, selectors: typeof bootstrapSelectors) {
  return (
    group?.hooks.length === selectors.length &&
    selectors.every((selector) => {
      const matching = group.hooks.filter(({ id }) => id === selector.id);
      const [hook] = matching;
      if (matching.length !== 1) return false;
      return (
        hook?.id === selector.id &&
        hook.slot === selector.id &&
        hook.operation === selector.operation &&
        isDeepStrictEqual(hook.source, selector.source) &&
        (hook.operation !== "insert" ||
          (selector.operation === "insert" && hook.side === selector.side)) &&
        hook.expectedBytes === Buffer.from(selector.literal).toString("base64") &&
        Number.isSafeInteger(hook.startByte) &&
        hook.startByte >= 0 &&
        hook.endByte - hook.startByte === Buffer.byteLength(selector.literal) &&
        group.symbolSlots[selector.realm]?.[selector.id] === selector.symbol
      );
    })
  );
}

function validate(pack: bindingPack<bindingGroup>, report: bindingReport) {
  const treasury = report.capabilities.treasury.kind === "available";
  if (
    !isDeepStrictEqual(pack.key, key) ||
    !isDeepStrictEqual(report.key, key) ||
    report.bootstrap.kind !== "available" ||
    !complete(pack.boot, bootstrapSelectors) ||
    (treasury
      ? !complete(pack.capabilities.treasury, treasurySelectors)
      : report.capabilities.treasury.kind !== "unavailable" ||
        pack.capabilities.treasury !== undefined)
  ) {
    throw new Error("Binding pack and report must describe the complete pinned groups");
  }
  return treasury;
}

async function version(name: string) {
  const manifest = JSON.parse(await readFile(`packages/${name}/package.json`, "utf8"));
  return manifest.version as string;
}

async function run() {
  const { values } = parseArgs({
    options: {
      pack: { type: "string" },
      report: { type: "string" },
      "out-dir": { type: "string" },
      "native-commands": { type: "string" },
    },
  });
  const output = values["out-dir"] ?? "packages/runtime/dist";
  const bound = values.pack !== undefined || values.report !== undefined;
  if (bound && (!values.pack || !values.report || !values["out-dir"]))
    throw new Error("Pass pack, report and out-dir together");
  const bindings: bindingPack<bindingGroup> | undefined = values.pack
    ? JSON.parse(await readFile(values.pack, "utf8"))
    : undefined;
  const treasury =
    bindings && values.report
      ? validate(bindings, JSON.parse(await readFile(values.report, "utf8")))
      : false;
  const [runtimeVersion, sdkVersion] = await Promise.all([version("runtime"), version("sdk")]);
  const commandRecords: unknown = values["native-commands"]
    ? JSON.parse(await readFile(values["native-commands"], "utf8"))
    : [];
  if (
    !Array.isArray(commandRecords) ||
    !commandRecords.every(
      (record) => Array.isArray(record) && record.every((name) => typeof name === "string"),
    )
  )
    throw new Error("Expected command names grouped by native record");
  const linkage = await createLinkage(runtimeVersion, commandRecords);
  const linkageDirectory = join(output, "linkage", "v1");
  await mkdir(linkageDirectory, { recursive: true });
  await writeFile(join(linkageDirectory, "worker.js"), linkage.worker);
  await writeFile(
    join(linkageDirectory, "renderer-linkage.json"),
    `${JSON.stringify(linkage.manifest)}\n`,
  );

  for (const realm of runtimeRealms) {
    const label = { key, realm } satisfies realmOutputLabel;
    const binding = `__geomodforge_${realm}`;
    const runtime = `globalThis.${binding}`;
    const config: UserConfig = {
      entry: { [realm]: `packages/runtime/src/${realm}/entry.ts` },
      outDir: output,
      clean: false,
      format: "iife",
      globalName: binding,
      platform: realm === "renderer" ? "browser" : "neutral",
      target: "es2024",
      tsconfig: "packages/runtime/tsconfig.json",
      deps: {
        alwaysBundle: [
          "@geomodforge/contracts",
          ...Object.values(rendererLinkage.specifiers),
          "@solidjs/signals",
        ],
      },
      dts: false,
      define: {
        runtimeBuildKey: JSON.stringify(key),
        runtimeTreasuryNames: JSON.stringify(linkage.names),
      },
      banner: `/* geomodforge ${JSON.stringify(label)} */`,
      outExtensions: () => ({ js: ".js" }),
      plugins: [
        ...(realm === "renderer" ? [linkage.rendererPlugin] : []),
        {
          name: "isolated-runtime",
          generateBundle(_options, bundle) {
            const [chunk] = Object.values(bundle);
            if (
              Object.keys(bundle).length !== 1 ||
              chunk?.type !== "chunk" ||
              chunk.imports.length ||
              chunk.dynamicImports.length
            )
              throw new Error(`Non-isolated ${realm} output`);
          },
        },
      ],
    };
    await build({ ...config, config: false });
    const code = await readFile(join(output, `${realm}.iife.js`), "utf8");
    const snippets: Record<string, string> = {};
    const boot = bindings?.boot?.symbolSlots[realm];
    const optional = bindings?.capabilities.treasury?.symbolSlots[realm];
    if (bound) {
      if (realm === "main") {
        if (treasury) {
          snippets["main-worker-scripts"] =
            `physicalCores: () => physicalCores, modScripts: () => ${runtime}?.supply() ?? modScripts });`;
          snippets["main-scanner-read"] = `let geomodforgeLeadingBom = false;
    try {
      const bytes = await context.readFile(entry.file, entry.limit);
      geomodforgeLeadingBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      text = decode(bytes);
    }`;
          snippets["main-scanner-source"] =
            `result.script = { file: entry.file, source: geomodforgeLeadingBom && Object.hasOwn(manifest.data ?? {}, ${JSON.stringify(reservedDescriptorKey)}) ? "\\uFEFF" + text : text };`;
        }
        snippets["main-presentation"] = `
          const key = Symbol.for('geomodforge.nativePresentation');
          (assets[key] ??= {entries: [], images}).entries.push([id, asset]);
        `;
        snippets["mod-protocol"] =
          "{scheme:'geomodforge',privileges:{standard:true,secure:true,corsEnabled:true,supportFetchAPI:true}},";
        const modHost = boot?.["main-mod-snapshot"];
        snippets["main-mod-snapshot"] = `${code}
        modScripts = await (async () => {
          try {
            const { readModFile } = require('./mods/mod-files');
            const { MOD_LIMITS } = require('./mods/mod-manifest');
            const { randomUUID, createHash } = require('node:crypto');
            const { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, watch } = require('node:fs');
            const { realpath } = require('node:fs/promises');
            const { join } = require('node:path');
            const { BrowserWindow, dialog } = require('electron');
            const profile = app.getPath('userData');
            const readRole = (root, path) => readModFile(root, path, MOD_LIMITS.scriptBytes);
            const launch = await ${binding}.start(${modHost}, {
              consent: ${binding}.nativeConsent(profile, {
                join,
                readText: (path) => readFileSync(path, 'utf8'),
                writeText: writeFileSync,
                rename: renameSync,
                show: (options) => dialog.showMessageBox(BrowserWindow.getAllWindows().find((window) => window.webContents.mainFrame.url === globalThis.__geomodforgeGamePage), options),
              }),
              newId: randomUUID,
              profile,
              canonicalFolder: realpath,
              digest: (value) => createHash('sha256').update(value).digest('hex'),
              readRole,
              runtimeVersion:${JSON.stringify(runtimeVersion)}, sdkVersion:${JSON.stringify(sdkVersion)},
              workerRecipe:${JSON.stringify(linkage.worker)}, issuedRuntimeRange:${JSON.stringify(linkage.manifest.runtimeRange)},
              capabilities:${JSON.stringify(treasury ? ["treasury"] : [])},
              openFeed: ${binding}.pairingFeed(profile, {
                readText: (path) => readFileSync(path, 'utf8'),
                writeText: writeFileSync,
                createDirectory: (path) => mkdirSync(path, {recursive:true}),
                removeDirectory: (path) => rmSync(path, {recursive:true,force:true}),
                join,
                readMetadata: async (root, path) => new TextDecoder().decode(await readModFile(root, path, MOD_LIMITS.manifestBytes)),
                readRole,
                watch: (path, receive) => {
                  const watcher = watch(path, (_event, name) => receive(name));
                  return () => watcher.close();
                },
              })
            });
            ${runtime} = { resources: launch.resources, bind: ${binding}.bindWindow, supply: launch.supply };
            return launch.ordinary;
          } catch {
            return ${binding}.ordinaryScripts(${modHost});
          }
        })();
        desktopReady = true;
        createWindow();`;
        snippets["main-game-window"] =
          `\nglobalThis.__geomodforgeGamePage = require('node:url').pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href;
        if (${runtime}) ${runtime}.bind(
          ${runtime}.resources, win, globalThis.__geomodforgeGamePage,
          require('electron').ipcMain, (result) => result ? new Response(result.bytes, {headers:result.headers}) : new Response(null, {status:404})
        );\n`;
        snippets["main-mod-snapshot"] = `\n${snippets["main-mod-snapshot"]}\n`;
      }
      if (realm === "preload")
        snippets["preload-desktop"] =
          `\n${code}\n${binding}.install(${boot?.["preload-desktop"]}, ipcRenderer);\n`;
      if (realm === "renderer") {
        const manager = bootstrapSelectors.find(({ id }) => id === "renderer-manager")?.literal;
        snippets["renderer-manager"] =
          manager?.replace(
            "function ie(ne){",
            `function ie(ne){void ${runtime}?.manager.render(A('geomodforge'), c && h === 'manage' ? ne : undefined).catch(() => {});`,
          ) ?? "";
        snippets["renderer-manager-outlet"] = '<div data-mods-part="geomodforge"></div>';
        snippets["renderer-manager-close"] = `${runtime}?.manager.close(),`;
        snippets["renderer-manager-atelier"] = `${runtime}?.manager.close(),`;
        snippets["script-csp"] = "script-src 'self' geomodforge://ui";
        snippets["style-csp"] = "style-src 'self' geomodforge://ui";
        snippets["renderer-shell"] =
          `(()=>{${code}\n${runtime} = ${binding};${runtime}.connect(window);})(),`;
        if (treasury)
          snippets["renderer-promotion"] =
            `${runtime}.promote(() => (${treasurySelectors.find(({ id }) => id === "renderer-promotion")?.literal}), () => ${optional?.["renderer-promotion"]})`;
      }
      if (realm === "worker") {
        snippets["worker-entry"] = `${binding}Boot=(()=>{\n${code}\nreturn ${binding};\n})(),`;
        if (treasury) {
          const native = treasurySelectors.find(({ id }) => id === "worker-campaign-boot")?.literal;
          if (native)
            snippets["worker-campaign-boot"] = native
              .replace("try{Bhr", `try{${binding}Boot.boot(this,()=>Bhr`)
              .replace("})}", "}))}");
          snippets["worker-enrollment-data"] =
            `r.data=AQA(r.sandbox,${binding}Boot.enroll(e.sim,r,a))`;
          snippets["worker-api"] =
            `return Object.freeze({...${binding}Boot.treasuryApi(a,t),mod:Object.freeze({id:t.id`;
          const ledger = Object.entries({
            player: "worker-player",
            sovereign: "worker-sovereign",
            account: "worker-account",
            budgetAccount: "worker-budget-account",
            cashBalance: "worker-cash",
            fundingBalance: "worker-funding",
            toUnits: "worker-grid",
            fromUnits: "worker-from-units",
            withinBounds: "worker-bounds",
            postCredit: "worker-credit",
          } as const)
            .map(([name, slot]) => {
              const symbol = optional?.[slot];
              if (!symbol) throw new Error(`Missing worker ledger symbol: ${slot}`);
              return `${name}:${symbol}`;
            })
            .join(",");
          snippets["worker-command"] =
            `const geomodforgeCommand=${binding}Boot.preflight(e,A,o,n.rules,t.args,{${ledger}});if(geomodforgeCommand?.reply)return geomodforgeCommand.reply;`;
          snippets["worker-command-invoke"] =
            `${binding}Boot.invoke(A,geomodforgeCommand?.call,()=>A.sandbox.call(n.fn,[i]))`;
          const status = treasurySelectors.find(({ id }) => id === "worker-status")?.literal;
          if (status)
            snippets["worker-status"] = status.replaceAll(
              "sessionEpoch:this.sessionEpoch",
              `...${binding}Boot.status(this.sim,this.sessionId,this.sessionEpoch)`,
            );
        }
      }
      if (realm === "main") snippets["main-game-window"] = `\n${snippets["main-game-window"]}\n`;
    }
    await writeFile(
      join(output, `${realm}.json`),
      JSON.stringify({
        label,
        code,
        snippets,
      }),
    );
  }
}

await run();
