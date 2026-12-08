import type { selector } from "../target.js";
import { workerBundlePath } from "./worker-paths.js";

export const treasurySelectors: readonly selector[] = [
  {
    id: "main-worker-scripts",
    realm: "main",
    source: { kind: "packed", path: "electron/main.js" },
    literal: "physicalCores: () => physicalCores, modScripts: () => modScripts });",
    operation: "insert",
    side: "before",
    context: "registerSimulationProcesses",
  },
  {
    id: "preload-worker-port",
    realm: "preload",
    source: { kind: "packed", path: "electron/preload.js" },
    literal:
      "ipcRenderer.on('simulation:port', (event, payload) => {\n  window.postMessage({ type: 'geo-simulation-port', id: payload.id }, '*',",
    operation: "verify",
  },
  {
    id: "renderer-session",
    realm: "renderer",
    source: { kind: "packed", path: "renderer/app.bundle.js" },
    literal:
      "var nZ=class extends aZ{constructor(t={}){let a=t.client||new XY(t);super(a),this.bootCleanups=[]}",
    operation: "verify",
    symbol: "nZ",
  },
  {
    id: "renderer-native-calls",
    realm: "renderer",
    source: { kind: "packed", path: "renderer/app.bundle.js" },
    literal:
      "async subscribe(t,a={}){return this.client.subscribeView(t,a,!0)}async unsubscribe(t){return this.client.subscribeView(t,{},!1)}async queryView(t,a={}){return this.client.viewSnapshot(t,a)}async command(t,a=[]){return(await this.client.domainCall(t,a)).result}",
    operation: "verify",
  },
  {
    id: "renderer-promotion",
    realm: "renderer",
    source: { kind: "packed", path: "renderer/app.bundle.js" },
    literal: "He=s,ygt.attach(s)",
    operation: "replace",
    symbol: "He",
  },
  {
    id: "worker-campaign-boot",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      "this.sim=g;try{Bhr(g,{platform:this.modScriptPlatform===void 0?$Ft():this.modScriptPlatform})}",
    operation: "replace",
    symbol: "Bhr",
  },
  {
    id: "worker-enrollment",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      "for(let r of t.scripts)a.mods.push(nQA(a,t,r));for(let r of a.mods)r.failed||sQA(a,r);",
    operation: "verify",
  },
  {
    id: "worker-api",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: 'function rQA(e,t){let a=e.sim,r=n=>{if(t.phase!=="setup")',
    operation: "insert",
    side: "before",
    symbol: "rQA",
  },
  {
    id: "worker-registration",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: "function sQA(",
    operation: "verify",
    symbol: "sQA",
  },
  {
    id: "worker-status",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      'status(t=!1){let a=this.requireSession();if(!this.fault&&(a._dayFault||a._dayJob?.fault)&&this.latchFault("day",a._dayFault||a._dayJob?.fault,{dayFault:a._dayFault||a._dayJob?.fault}),this.fault)return Object.freeze({...EQo(a,!1,this.fault),sessionEpoch:this.sessionEpoch,commitRevision:this.commitRevision});let o=(!!t||!!a.peekViewDelta?.())&&!a._dayJob&&this.viewSubscriptions.size?this.subscribedViews():null,A=EQo(a,t),n=Object.freeze({...A,sessionEpoch:this.sessionEpoch,commitRevision:this.commitRevision});if(!n.changed||!o)return n;let i={...n,views:o},s=BQo(Object.values(o));return iS(i,s),Object.freeze(i)}',
    operation: "replace",
  },
  {
    id: "worker-command",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: 'function Qhr(e,t={}){let a=pX.get(e),r=String(t?.modId||""),o=String(t?.name||"")',
    operation: "insert",
    side: "after",
    symbol: "Qhr",
  },
  {
    id: "worker-player",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: "function V(e,t=gu){let a=ae(e,t);return a==null?null:e?.countries?.get?.(a)||null}",
    operation: "verify",
    symbol: "V",
  },
  {
    id: "worker-cash",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      "function La(e,t){let a=Id(e,t),r=b3(e,t,a?.cashAccountId),o=a?r?.balanceBn:t?.treasury===void 0?0:t.treasury;",
    operation: "verify",
    symbol: "La",
  },
  {
    id: "worker-grid",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      'function Ee(e,t="exact"){if(!Number.isFinite(e)||e<0)throw new Error("mangopay:amount");let a=e*1e8',
    operation: "verify",
    symbol: "Ee",
  },
  {
    id: "worker-credit",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      'function v3(e,t,a,r={}){if(!Number.isFinite(a)||a<0)throw new Error("treasury:receipt-amount")',
    operation: "verify",
    symbol: "v3",
  },
  {
    id: "worker-debit",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: "function wd(e,t,a,r={}){let o=tA(e,t,a,r),A=o.requestedBn",
    operation: "verify",
    symbol: "wd",
  },
  {
    id: "worker-rules",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: "function tUt(e,t){if(t.rulesMarked)return;t.rulesMarked=!0",
    operation: "verify",
    symbol: "tUt",
  },
  {
    id: "worker-day-dispatch",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: 'Pe("runModScriptDay",()=>phr(e,{monthClosed:!!a})),yield qe.DAILY_MODS',
    operation: "verify",
  },
  {
    id: "worker-notice",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal:
      'function chr(e,t){let a=e.sim;for(let r of t.actions.splice(0))try{if(r.kind==="notify"){J(a,"mods.notice"',
    operation: "verify",
    symbol: "chr",
  },
];
