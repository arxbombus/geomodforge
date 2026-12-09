import { bindingSlot } from "@geomodforge/contracts";
import { type selector, selectorFor } from "../target.js";

export const treasurySelectors: readonly selector[] = [
  selectorFor(bindingSlot.mainWorkerScripts, {
    literal: "physicalCores: () => physicalCores, modScripts: () => modScripts });",
    context: "registerSimulationProcesses",
  }),
  selectorFor(bindingSlot.preloadWorkerPort, {
    literal:
      "ipcRenderer.on('simulation:port', (event, payload) => {\n  window.postMessage({ type: 'geo-simulation-port', id: payload.id }, '*',",
  }),
  selectorFor(bindingSlot.rendererSession, {
    literal:
      "var nZ=class extends aZ{constructor(t={}){let a=t.client||new XY(t);super(a),this.bootCleanups=[]}",
    symbol: "nZ",
  }),
  selectorFor(bindingSlot.rendererNativeCalls, {
    literal:
      "async subscribe(t,a={}){return this.client.subscribeView(t,a,!0)}async unsubscribe(t){return this.client.subscribeView(t,{},!1)}async queryView(t,a={}){return this.client.viewSnapshot(t,a)}async command(t,a=[]){return(await this.client.domainCall(t,a)).result}",
  }),
  selectorFor(bindingSlot.rendererPromotion, {
    literal: "He=s,ygt.attach(s)",
    symbol: "He",
  }),
  selectorFor(bindingSlot.workerCampaignBoot, {
    literal:
      "this.sim=g;try{Bhr(g,{platform:this.modScriptPlatform===void 0?$Ft():this.modScriptPlatform})}",
    symbol: "Bhr",
  }),
  selectorFor(bindingSlot.workerEvaluation, { literal: "r.sandbox.evaluate(a.source)" }),
  selectorFor(bindingSlot.workerEnrollment, {
    literal:
      "for(let r of t.scripts)a.mods.push(nQA(a,t,r));for(let r of a.mods)r.failed||sQA(a,r);",
  }),
  selectorFor(bindingSlot.workerApi, {
    literal: "return Object.freeze({mod:Object.freeze({id:t.id",
  }),
  selectorFor(bindingSlot.workerRegistration, {
    literal: "function sQA(",
    symbol: "sQA",
  }),
  selectorFor(bindingSlot.workerStatus, {
    literal:
      'status(t=!1){let a=this.requireSession();if(!this.fault&&(a._dayFault||a._dayJob?.fault)&&this.latchFault("day",a._dayFault||a._dayJob?.fault,{dayFault:a._dayFault||a._dayJob?.fault}),this.fault)return Object.freeze({...EQo(a,!1,this.fault),sessionEpoch:this.sessionEpoch,commitRevision:this.commitRevision});let o=(!!t||!!a.peekViewDelta?.())&&!a._dayJob&&this.viewSubscriptions.size?this.subscribedViews():null,A=EQo(a,t),n=Object.freeze({...A,sessionEpoch:this.sessionEpoch,commitRevision:this.commitRevision});if(!n.changed||!o)return n;let i={...n,views:o},s=BQo(Object.values(o));return iS(i,s),Object.freeze(i)}',
  }),
  selectorFor(bindingSlot.workerCommand, {
    literal: "let i=(Array.isArray(t.args)?t.args:[]).slice",
  }),
  selectorFor(bindingSlot.workerPlayer, {
    literal: "function V(e,t=gu){let a=ae(e,t);return a==null?null:e?.countries?.get?.(a)||null}",
    symbol: "V",
  }),
  selectorFor(bindingSlot.workerCash, {
    literal:
      "function La(e,t){let a=Id(e,t),r=b3(e,t,a?.cashAccountId),o=a?r?.balanceBn:t?.treasury===void 0?0:t.treasury;",
    symbol: "La",
  }),
  selectorFor(bindingSlot.workerGrid, {
    literal:
      'function Ee(e,t="exact"){if(!Number.isFinite(e)||e<0)throw new Error("mangopay:amount");let a=e*1e8',
    symbol: "Ee",
  }),
  selectorFor(bindingSlot.workerCredit, {
    literal:
      'function v3(e,t,a,r={}){if(!Number.isFinite(a)||a<0)throw new Error("treasury:receipt-amount")',
    symbol: "v3",
  }),
  selectorFor(bindingSlot.workerDebit, {
    literal: "function wd(e,t,a,r={}){let o=tA(e,t,a,r),A=o.requestedBn",
    symbol: "wd",
  }),
  selectorFor(bindingSlot.workerRules, {
    literal: "function tUt(e,t){if(t.rulesMarked)return;t.rulesMarked=!0",
    symbol: "tUt",
  }),
  selectorFor(bindingSlot.workerDayDispatch, {
    literal: 'Pe("runModScriptDay",()=>phr(e,{monthClosed:!!a})),yield qe.DAILY_MODS',
  }),
  selectorFor(bindingSlot.workerNotice, {
    literal:
      'function chr(e,t){let a=e.sim;for(let r of t.actions.splice(0))try{if(r.kind==="notify"){J(a,"mods.notice"',
    symbol: "chr",
  }),
  selectorFor(bindingSlot.mainScannerRead, {
    literal: "try { text = decode(await context.readFile(entry.file, entry.limit)); }",
  }),
  selectorFor(bindingSlot.mainScannerSource, {
    literal: "result.script = { file: entry.file, source: text };",
  }),
  selectorFor(bindingSlot.workerEnrollmentData, {
    literal: "r.data=AQA(r.sandbox,a.data)",
  }),
  selectorFor(bindingSlot.workerCommandInvoke, {
    literal: "A.sandbox.call(n.fn,[i])",
  }),
  selectorFor(bindingSlot.workerSovereign, {
    literal:
      "function Id(e,t){return t?.key==null?null:e?.finance?.sovereigns?.[String(t.key)]||null}",
    symbol: "Id",
  }),
  selectorFor(bindingSlot.workerAccount, {
    literal: "function b3(e,t,a){return a&&e?.finance?.accounts?.[a]||null}",
    symbol: "b3",
  }),
  selectorFor(bindingSlot.workerBudgetAccount, {
    literal: "function v9(e,t,a,r){let o=Id(e,t);",
    symbol: "v9",
  }),
  selectorFor(bindingSlot.workerFunding, {
    literal: "function LA(e,t){let a=Id(e,t),r=b3(e,t,a?.fundingNeedLiabilityAccountId)",
    symbol: "LA",
  }),
  selectorFor(bindingSlot.workerFromUnits, {
    literal: "function Ze(e){if(!Number.isSafeInteger(e)||e<0)",
    symbol: "Ze",
  }),
  selectorFor(bindingSlot.workerBounds, {
    literal: "var sk=2**26,Yi=",
    symbol: "Yi",
  }),
];
