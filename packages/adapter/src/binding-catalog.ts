export const packedPaths = [
  "electron/main.js",
  "electron/preload.js",
  "renderer/app.bundle.js",
] as const;
export const looseWorkerPath = "resources/app.asar.unpacked/renderer/simulation-worker.bundle.js";
export const workerEntryPath = "renderer/simulation-worker.bundle.js";

export type BindingSource =
  | { kind: "packed"; path: (typeof packedPaths)[number] }
  | { kind: "loose"; path: typeof looseWorkerPath };

export type BindingEntry = { name: string; source: BindingSource; literal: string };
export type BindingRange = Omit<BindingEntry, "literal"> & { startByte: number; endByte: number };
export type BindingFailure = Omit<BindingEntry, "literal"> & { expected: 1; actual: number };

export const bindingCatalog: readonly BindingEntry[] = [
  {
    name: "main-scheme",
    source: { kind: "packed", path: packedPaths[0] },
    literal: "if (primaryInstance) {\nregisterModScheme(protocol);",
  },
  {
    name: "main-game-window",
    source: { kind: "packed", path: packedPaths[0] },
    literal:
      "const gamePage = path.join(__dirname, '..', 'renderer', 'index.html');\n  win.loadFile(gamePage);",
  },
  {
    name: "main-mod-snapshot",
    source: { kind: "packed", path: packedPaths[0] },
    literal:
      "modScripts = modHost.scripts || Object.freeze([]);\n  desktopReady = true;\n  createWindow();",
  },
  {
    name: "main-worker-scripts",
    source: { kind: "packed", path: packedPaths[0] },
    literal: "physicalCores: () => physicalCores, modScripts: () => modScripts });",
  },
  {
    name: "preload-desktop",
    source: { kind: "packed", path: packedPaths[1] },
    literal: "contextBridge.exposeInMainWorld('desktop', {\n  simulation:",
  },
  {
    name: "preload-worker-port",
    source: { kind: "packed", path: packedPaths[1] },
    literal:
      "ipcRenderer.on('simulation:port', (event, payload) => {\n  window.postMessage({ type: 'geo-simulation-port', id: payload.id }, '*',",
  },
  {
    name: "renderer-shell",
    source: { kind: "packed", path: packedPaths[2] },
    literal: "window.__geo={globe:xe,world:Nr,ui:_e,audio:nn,recorder:X3a,dm:Jr,getSim:()=>He",
  },
  {
    name: "renderer-session",
    source: { kind: "packed", path: packedPaths[2] },
    literal:
      "var nZ=class extends aZ{constructor(t={}){let a=t.client||new XY(t);super(a),this.bootCleanups=[]}",
  },
  {
    name: "renderer-native-calls",
    source: { kind: "packed", path: packedPaths[2] },
    literal:
      "async subscribe(t,a={}){return this.client.subscribeView(t,a,!0)}async unsubscribe(t){return this.client.subscribeView(t,{},!1)}async queryView(t,a={}){return this.client.viewSnapshot(t,a)}async command(t,a=[]){return(await this.client.domainCall(t,a)).result}",
  },
  {
    name: "renderer-navigation",
    source: { kind: "packed", path: packedPaths[2] },
    literal:
      'navigate(e,t){return e?.kind==="module"&&VFe(this),this._navigation.navigate(e,t)},goBack(){return this._navigation.back()}',
  },
  {
    name: "renderer-speed-guard",
    source: { kind: "packed", path: packedPaths[2] },
    literal: "function sgt(e){if(!He)return!1;let t=Cze(e,He.speedIdx,Wo.previousSpeed);",
  },
  {
    name: "worker-campaign-boot",
    source: { kind: "loose", path: looseWorkerPath },
    literal:
      "this.sim=g;try{Bhr(g,{platform:this.modScriptPlatform===void 0?$Ft():this.modScriptPlatform})}",
  },
  {
    name: "worker-enrollment",
    source: { kind: "loose", path: looseWorkerPath },
    literal:
      "for(let r of t.scripts)a.mods.push(nQA(a,t,r));for(let r of a.mods)r.failed||sQA(a,r);",
  },
  {
    name: "worker-api",
    source: { kind: "loose", path: looseWorkerPath },
    literal: 'function rQA(e,t){let a=e.sim,r=n=>{if(t.phase!=="setup")',
  },
  {
    name: "worker-command",
    source: { kind: "loose", path: looseWorkerPath },
    literal: 'function Qhr(e,t={}){let a=pX.get(e),r=String(t?.modId||""),o=String(t?.name||"")',
  },
  {
    name: "worker-player",
    source: { kind: "loose", path: looseWorkerPath },
    literal: "function V(e,t=gu){let a=ae(e,t);return a==null?null:e?.countries?.get?.(a)||null}",
  },
  {
    name: "worker-cash",
    source: { kind: "loose", path: looseWorkerPath },
    literal:
      "function La(e,t){let a=Id(e,t),r=b3(e,t,a?.cashAccountId),o=a?r?.balanceBn:t?.treasury===void 0?0:t.treasury;",
  },
  {
    name: "worker-grid",
    source: { kind: "loose", path: looseWorkerPath },
    literal:
      'function Ee(e,t="exact"){if(!Number.isFinite(e)||e<0)throw new Error("mangopay:amount");let a=e*1e8',
  },
  {
    name: "worker-credit",
    source: { kind: "loose", path: looseWorkerPath },
    literal:
      'function v3(e,t,a,r={}){if(!Number.isFinite(a)||a<0)throw new Error("treasury:receipt-amount")',
  },
  {
    name: "worker-debit",
    source: { kind: "loose", path: looseWorkerPath },
    literal: "function wd(e,t,a,r={}){let o=tA(e,t,a,r),A=o.requestedBn",
  },
  {
    name: "worker-rules",
    source: { kind: "loose", path: looseWorkerPath },
    literal: "function tUt(e,t){if(t.rulesMarked)return;t.rulesMarked=!0",
  },
  {
    name: "worker-day-dispatch",
    source: { kind: "loose", path: looseWorkerPath },
    literal: 'Pe("runModScriptDay",()=>phr(e,{monthClosed:!!a})),yield qe.DAILY_MODS',
  },
  {
    name: "worker-notice",
    source: { kind: "loose", path: looseWorkerPath },
    literal:
      'function chr(e,t){let a=e.sim;for(let r of t.actions.splice(0))try{if(r.kind==="notify"){J(a,"mods.notice"',
  },
];

export function matchBindings(
  sources: ReadonlyMap<BindingSource["path"], Buffer>,
  catalog: readonly BindingEntry[] = bindingCatalog,
): { ok: true; inventory: BindingRange[] } | { ok: false; failures: BindingFailure[] } {
  const inventory: BindingRange[] = [];
  const failures: BindingFailure[] = [];
  for (const { name, source, literal } of catalog) {
    const bytes = sources.get(source.path);
    if (!bytes) throw new Error(`Read error for ${source.path}: source is unavailable`);
    const signature = Buffer.from(literal, "utf8");
    if (!signature.length) throw new Error(`Empty binding signature for ${name}`);

    const startByte = bytes.indexOf(signature);
    let actual = 0;
    for (let offset = startByte; offset !== -1; offset = bytes.indexOf(signature, offset + 1)) {
      actual++;
    }
    if (actual === 1) {
      inventory.push({ name, source, startByte, endByte: startByte + signature.length });
    } else {
      failures.push({ name, source, expected: 1, actual });
    }
  }
  return failures.length ? { ok: false, failures } : { ok: true, inventory };
}
