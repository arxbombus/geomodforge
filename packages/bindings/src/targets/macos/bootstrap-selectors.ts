import { bindingSlot } from "@geomodforge/contracts";
import { type selector, selectorFor } from "../target.js";

export const bootstrapSelectors: readonly selector[] = [
  selectorFor(bindingSlot.mainScheme, {
    literal: "if (primaryInstance) {\nregisterModScheme(protocol);",
  }),
  selectorFor(bindingSlot.mainDiagnosticProfile, {
    literal: "const diagnostics = createDiagnosticLog(app, {",
  }),
  selectorFor(bindingSlot.mainGameWindow, {
    literal:
      "const gamePage = path.join(__dirname, '..', 'renderer', 'index.html');\n  win.loadFile(gamePage);",
  }),
  selectorFor(bindingSlot.mainModSnapshot, {
    literal:
      "modScripts = modHost.scripts || Object.freeze([]);\n  desktopReady = true;\n  createWindow();",
    symbol: "modHost",
  }),
  selectorFor(bindingSlot.preloadDesktop, {
    literal: "contextBridge.exposeInMainWorld('desktop', {\n  simulation:",
    symbol: "contextBridge",
  }),
  selectorFor(bindingSlot.rendererShell, {
    literal: "window.__geo={globe:xe,world:Nr,ui:_e,audio:nn,recorder:X3a,dm:Jr,getSim:()=>He",
    symbol: "He",
  }),
  selectorFor(bindingSlot.mainPresentation, {
    literal: "for (const asset of captured) {",
  }),
  selectorFor(bindingSlot.rendererManager, {
    literal: "function ie(ne){if(!ne){T.clear(),q.clear();return}",
  }),
  selectorFor(bindingSlot.rendererManagerOutlet, {
    literal: '<p class="empty-note" data-i18n="mods.orderHint"></p></details>',
  }),
  selectorFor(bindingSlot.rendererManagerAtelier, {
    literal: 'function G(ne){h=ne,ne==="atelier"?(',
  }),
  selectorFor(bindingSlot.rendererManagerClose, {
    literal: 'function Ie(){if(c){c=!1,e.classList.add("hidden"),R.release(),T.clear(),q.clear(),',
  }),
  selectorFor(bindingSlot.modProtocol, {
    literal: "registerSchemesAsPrivileged([",
    context: "function registerModScheme(",
  }),
  selectorFor(bindingSlot.scriptCsp, {
    literal: "script-src 'self'",
    context: "Content-Security-Policy",
  }),
  selectorFor(bindingSlot.styleCsp, {
    literal: "style-src 'self'",
    context: "Content-Security-Policy",
  }),
  selectorFor(bindingSlot.workerEntry, {
    literal: "pQo=new LEt",
    symbol: "LEt",
  }),
];
