import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  bootstrapSelectors,
  createBindingKey,
  macWorkerLedger,
  treasurySelectors,
} from "@geomodforge/bindings";
import {
  availabilityKind,
  bindingArtifact,
  type bindingGroup,
  bindingOperation,
  type bindingPack,
  type bindingReport,
  bindingSlot,
  canonicalJson,
  capabilityId,
  gamePageGlobal,
  mainApi,
  mainHookApi,
  mainLaunchApi,
  mainResponseApi,
  nativePackage,
  nativePresentationKey,
  preloadApi,
  type realmBuildOutput,
  realmId,
  type realmOutputLabel,
  rendererApi,
  rendererLinkage,
  rendererManagerApi,
  rendererOutlet,
  rendererProtocol,
  reservedDescriptorKey,
  runtimeBuildDefine,
  runtimeGlobalPrefix,
  runtimeRealms,
  sortHelperInventory,
  workerApi,
  workerBootSuffix,
  workerPreflightApi,
} from "@geomodforge/contracts";
import { build, type UserConfig } from "tsdown";
import { createLinkage } from "../packages/runtime/build/linkage/linkage.ts";
import { artifactFlag } from "./artifact-inputs.ts";
import { emitWorkerLedger } from "./emit-worker-ledger.ts";

const nativeImport = {
  modFiles: "./mods/mod-files",
  modManifest: "./mods/mod-manifest",
  crypto: "node:crypto",
  fs: "node:fs",
  fsPromises: "node:fs/promises",
  path: "node:path",
  electron: "electron",
  url: "node:url",
  userData: "userData",
} as const;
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
        (hook.operation !== bindingOperation.insert ||
          (selector.operation === bindingOperation.insert && hook.side === selector.side)) &&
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
  const treasury = report.capabilities[capabilityId.treasury].kind === availabilityKind.available;
  if (
    !isDeepStrictEqual(pack.key, key) ||
    !isDeepStrictEqual(report.key, key) ||
    report.bootstrap.kind !== availabilityKind.available ||
    !complete(pack.boot, bootstrapSelectors) ||
    pack.boot?.workerLedger !== undefined ||
    (treasury
      ? !complete(pack.capabilities[capabilityId.treasury], treasurySelectors) ||
        !isDeepStrictEqual(pack.capabilities[capabilityId.treasury]?.workerLedger, macWorkerLedger)
      : report.capabilities[capabilityId.treasury].kind !== availabilityKind.unavailable ||
        pack.capabilities[capabilityId.treasury] !== undefined)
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
      [artifactFlag.pack]: { type: "string" },
      [artifactFlag.report]: { type: "string" },
      [artifactFlag.outDir]: { type: "string" },
      [artifactFlag.nativeCommands]: { type: "string" },
    },
  });
  const {
    [artifactFlag.pack]: packPath,
    [artifactFlag.report]: reportPath,
    [artifactFlag.outDir]: outDir,
    [artifactFlag.nativeCommands]: commandsPath,
  } = values;
  const output = outDir ?? "packages/runtime/dist";
  const bound = packPath !== undefined || reportPath !== undefined;
  if (bound && (!packPath || !reportPath || !outDir))
    throw new Error("Pass pack, report and out-dir together");
  const bindings: bindingPack<bindingGroup> | undefined = packPath
    ? JSON.parse(await readFile(packPath, "utf8"))
    : undefined;
  const treasury =
    bindings && reportPath
      ? validate(bindings, JSON.parse(await readFile(reportPath, "utf8")))
      : false;
  const [runtimeVersion, sdkVersion] = await Promise.all([version("runtime"), version("sdk")]);
  const receipt = bindings && {
    packSha256: createHash("sha256").update(canonicalJson(bindings)).digest("hex"),
    treasury: treasury ? availabilityKind.available : availabilityKind.unavailable,
    runtimeVersion,
    implementedSdkVersion: sdkVersion,
    helpers: sortHelperInventory(
      bindings.capabilities[capabilityId.treasury]?.unpackedEvidence ?? [],
    ),
  };
  const commandRecords: unknown = commandsPath
    ? JSON.parse(await readFile(commandsPath, "utf8"))
    : [];
  if (
    !Array.isArray(commandRecords) ||
    !commandRecords.every(
      (record) => Array.isArray(record) && record.every((name) => typeof name === "string"),
    )
  )
    throw new Error("Expected command names grouped by native record");
  const linkage = await createLinkage(runtimeVersion, commandRecords);
  const linkageDirectory = join(output, rendererLinkage.directory);
  await mkdir(linkageDirectory, { recursive: true });
  await writeFile(join(linkageDirectory, nativePackage.worker), linkage.worker);
  await writeFile(
    join(linkageDirectory, rendererLinkage.manifest),
    `${JSON.stringify(linkage.manifest)}\n`,
  );

  for (const realm of runtimeRealms) {
    const label = { key, realm } satisfies realmOutputLabel;
    const binding = `${runtimeGlobalPrefix}${realm}`;
    const runtime = `globalThis.${binding}`;
    const config: UserConfig = {
      entry: { [realm]: `packages/runtime/src/${realm}/entry.ts` },
      outDir: output,
      clean: false,
      format: "iife",
      globalName: binding,
      platform: realm === realmId.renderer ? "browser" : "neutral",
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
        [runtimeBuildDefine]: JSON.stringify(key),
      },
      banner: `/* geomodforge ${JSON.stringify(label)} */`,
      outExtensions: () => ({ js: ".js" }),
      plugins: [
        ...(realm === realmId.renderer ? [linkage.rendererPlugin] : []),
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
    const code = await readFile(join(output, `${realm}${bindingArtifact.realmScript}`), "utf8");
    const snippets: realmBuildOutput["snippets"] = {};
    const boot = bindings?.boot?.symbolSlots[realm];
    const optional = bindings?.capabilities[capabilityId.treasury]?.symbolSlots[realm];
    if (bound) {
      if (realm === realmId.main) {
        if (treasury) {
          snippets[bindingSlot.mainWorkerScripts] =
            `physicalCores: () => physicalCores, modScripts: () => ${runtime}?.${mainHookApi.supply}() ?? modScripts });`;
          snippets[bindingSlot.mainScannerRead] = `let geomodforgeLeadingBom = false;
    try {
      const bytes = await context.readFile(entry.file, entry.limit);
      geomodforgeLeadingBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      text = decode(bytes);
    }`;
          snippets[bindingSlot.mainScannerSource] =
            `result.script = { file: entry.file, source: geomodforgeLeadingBom && Object.hasOwn(manifest.data ?? {}, ${JSON.stringify(reservedDescriptorKey)}) ? "\\uFEFF" + text : text };`;
        }
        snippets[bindingSlot.mainPresentation] = `
          const key = Symbol.for('${nativePresentationKey}');
          (assets[key] ??= {entries: [], images}).entries.push([id, asset]);
        `;
        snippets[bindingSlot.modProtocol] =
          `{scheme:'${rendererProtocol.scheme}',privileges:{standard:true,secure:true,corsEnabled:true,supportFetchAPI:true}},`;
        const modHost = boot?.[bindingSlot.mainModSnapshot];
        snippets[bindingSlot.mainModSnapshot] = `${code}
        modScripts = await (async () => {
          try {
            const { readModFile } = require('${nativeImport.modFiles}');
            const { MOD_LIMITS } = require('${nativeImport.modManifest}');
            const { randomUUID, createHash } = require('${nativeImport.crypto}');
            const { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, watch } = require('${nativeImport.fs}');
            const { realpath } = require('${nativeImport.fsPromises}');
            const { join } = require('${nativeImport.path}');
            const { BrowserWindow, dialog } = require('${nativeImport.electron}');
            const profile = app.getPath('${nativeImport.userData}');
            const readRole = (root, path) => readModFile(root, path, MOD_LIMITS.scriptBytes);
            const launch = await ${binding}.${mainApi.start}(${modHost}, {
              consent: ${binding}.${mainApi.nativeConsent}(profile, {
                join,
                readText: (path) => readFileSync(path, 'utf8'),
                writeText: writeFileSync,
                rename: renameSync,
                show: (options) => dialog.showMessageBox(BrowserWindow.getAllWindows().find((window) => window.webContents.mainFrame.url === globalThis.${gamePageGlobal}), options),
              }),
              newId: randomUUID,
              profile,
              canonicalFolder: realpath,
              digest: (value) => createHash('sha256').update(value).digest('hex'),
              readRole,
              runtimeVersion:${JSON.stringify(runtimeVersion)}, sdkVersion:${JSON.stringify(sdkVersion)},
              workerRecipe:${JSON.stringify(linkage.worker)}, issuedRuntimeRange:${JSON.stringify(linkage.manifest.runtimeRange)},
              capabilities:${JSON.stringify(treasury ? [capabilityId.treasury] : [])},
              openFeed: ${binding}.${mainApi.pairingFeed}(profile, {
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
            ${runtime} = { ${mainHookApi.resources}: launch.${mainLaunchApi.resources}, ${mainHookApi.bind}: ${binding}.${mainApi.bindWindow}, ${mainHookApi.supply}: launch.${mainLaunchApi.supply} };
            return launch.${mainLaunchApi.ordinary};
          } catch {
            return ${binding}.${mainApi.ordinaryScripts}(${modHost});
          }
        })();
        desktopReady = true;
        createWindow();`;
        snippets[bindingSlot.mainGameWindow] =
          `\nglobalThis.${gamePageGlobal} = require('${nativeImport.url}').pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href;
        if (${runtime}) ${runtime}.${mainHookApi.bind}(
          ${runtime}.${mainHookApi.resources}, win, globalThis.${gamePageGlobal},
          require('${nativeImport.electron}').ipcMain, (result) => result ? new Response(result.${mainResponseApi.bytes}, {headers:result.${mainResponseApi.headers}}) : new Response(null, {status:404})
        );\n`;
        snippets[bindingSlot.mainModSnapshot] = `\n${snippets[bindingSlot.mainModSnapshot]}\n`;
      }
      if (realm === realmId.preload)
        snippets[bindingSlot.preloadDesktop] =
          `\n${code}\n${binding}.${preloadApi.install}(${boot?.[bindingSlot.preloadDesktop]}, ipcRenderer);\n`;
      if (realm === realmId.renderer) {
        const manager = bootstrapSelectors.find(
          ({ id }) => id === bindingSlot.rendererManager,
        )?.literal;
        snippets[bindingSlot.rendererManager] =
          manager?.replace(
            "function ie(ne){",
            `function ie(ne){void ${runtime}?.${rendererApi.manager}.${rendererManagerApi.render}(A('${rendererOutlet.value}'), c && h === 'manage' ? ne : undefined).catch(() => {});`,
          ) ?? "";
        snippets[bindingSlot.rendererManagerOutlet] =
          `<div ${rendererOutlet.attribute}="${rendererOutlet.value}"></div>`;
        snippets[bindingSlot.rendererManagerClose] =
          `${runtime}?.${rendererApi.manager}.${rendererManagerApi.close}(),`;
        snippets[bindingSlot.rendererManagerAtelier] =
          `${runtime}?.${rendererApi.manager}.${rendererManagerApi.close}(),`;
        snippets[bindingSlot.scriptCsp] =
          `${rendererProtocol.csp.script} ${rendererProtocol.csp.self} ${rendererProtocol.origin}`;
        snippets[bindingSlot.styleCsp] =
          `${rendererProtocol.csp.style} ${rendererProtocol.csp.self} ${rendererProtocol.origin}`;
        snippets[bindingSlot.rendererShell] =
          `(()=>{${code}\n${runtime} = ${binding};${runtime}.${rendererApi.connect}(window);})(),`;
        if (treasury)
          snippets[bindingSlot.rendererPromotion] =
            `${runtime}.${rendererApi.promote}(() => (${treasurySelectors.find(({ id }) => id === bindingSlot.rendererPromotion)?.literal}), () => ${optional?.[bindingSlot.rendererPromotion]})`;
      }
      if (realm === realmId.worker) {
        snippets[bindingSlot.workerEntry] =
          `${binding}${workerBootSuffix}=(()=>{\n${code}\nreturn ${binding};\n})(),`;
        if (treasury) {
          const native = treasurySelectors.find(
            ({ id }) => id === bindingSlot.workerCampaignBoot,
          )?.literal;
          if (native)
            snippets[bindingSlot.workerCampaignBoot] = native
              .replace(
                "try{Bhr",
                `try{${binding}${workerBootSuffix}.${workerApi.boot}(this,()=>Bhr`,
              )
              .replace("})}", "}))}");
          snippets[bindingSlot.workerEnrollmentData] =
            `r.data=AQA(r.sandbox,${binding}${workerBootSuffix}.${workerApi.enroll}(e.sim,r,a))`;
          snippets[bindingSlot.workerApi] =
            `return Object.freeze({...${binding}${workerBootSuffix}.${workerApi.treasuryApi}(a,t),mod:Object.freeze({id:t.id`;
          const mapping = bindings?.capabilities[capabilityId.treasury]?.workerLedger;
          if (!mapping) throw new Error("Missing worker ledger mapping");
          const ledger = emitWorkerLedger(mapping, optional);
          snippets[bindingSlot.workerCommand] =
            `const geomodforgeCommand=${binding}${workerBootSuffix}.${workerApi.preflight}(e,A,o,n.rules,t.args,${ledger});if(geomodforgeCommand?.${workerPreflightApi.reply})return geomodforgeCommand.${workerPreflightApi.reply};`;
          snippets[bindingSlot.workerCommandInvoke] =
            `${binding}${workerBootSuffix}.${workerApi.invoke}(A,geomodforgeCommand?.${workerPreflightApi.call},()=>A.sandbox.call(n.fn,[i]))`;
          const status = treasurySelectors.find(
            ({ id }) => id === bindingSlot.workerStatus,
          )?.literal;
          if (status)
            snippets[bindingSlot.workerStatus] = status.replaceAll(
              "sessionEpoch:this.sessionEpoch",
              `...${binding}${workerBootSuffix}.${workerApi.status}(this.sim,this.sessionId,this.sessionEpoch)`,
            );
        }
      }
      if (realm === realmId.main)
        snippets[bindingSlot.mainGameWindow] = `\n${snippets[bindingSlot.mainGameWindow]}\n`;
    }
    await writeFile(
      join(output, `${realm}${bindingArtifact.realmData}`),
      JSON.stringify({
        label,
        code,
        snippets,
        ...(receipt ? { receipt } : {}),
      } satisfies realmBuildOutput),
    );
  }
}

await run();
