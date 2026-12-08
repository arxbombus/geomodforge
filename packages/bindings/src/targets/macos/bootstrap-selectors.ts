import type { selector } from "../target.js";
import { workerBundlePath } from "./worker-paths.js";

export const bootstrapSelectors: readonly selector[] = [
  {
    id: "main-scheme",
    realm: "main",
    source: { kind: "packed", path: "electron/main.js" },
    literal: "if (primaryInstance) {\nregisterModScheme(protocol);",
    operation: "verify",
  },
  {
    id: "main-game-window",
    realm: "main",
    source: { kind: "packed", path: "electron/main.js" },
    literal:
      "const gamePage = path.join(__dirname, '..', 'renderer', 'index.html');\n  win.loadFile(gamePage);",
    operation: "insert",
    side: "before",
  },
  {
    id: "main-mod-snapshot",
    realm: "main",
    source: { kind: "packed", path: "electron/main.js" },
    literal:
      "modScripts = modHost.scripts || Object.freeze([]);\n  desktopReady = true;\n  createWindow();",
    operation: "insert",
    side: "before",
  },
  {
    id: "preload-desktop",
    realm: "preload",
    source: { kind: "packed", path: "electron/preload.js" },
    literal: "contextBridge.exposeInMainWorld('desktop', {\n  simulation:",
    operation: "insert",
    side: "before",
    symbol: "contextBridge",
  },
  {
    id: "renderer-shell",
    realm: "renderer",
    source: { kind: "packed", path: "renderer/app.bundle.js" },
    literal: "window.__geo={globe:xe,world:Nr,ui:_e,audio:nn,recorder:X3a,dm:Jr,getSim:()=>He",
    operation: "insert",
    side: "before",
    symbol: "He",
  },
  {
    id: "mod-protocol",
    realm: "main",
    source: { kind: "packed", path: "electron/mods/mod-protocol.js" },
    literal: "registerSchemesAsPrivileged([",
    context: "function registerModScheme(",
    operation: "insert",
    side: "after",
  },
  {
    id: "script-csp",
    realm: "renderer",
    source: { kind: "packed", path: "renderer/index.html" },
    literal: "script-src 'self'",
    context: "Content-Security-Policy",
    operation: "replace",
  },
  {
    id: "style-csp",
    realm: "renderer",
    source: { kind: "packed", path: "renderer/index.html" },
    literal: "style-src 'self'",
    context: "Content-Security-Policy",
    operation: "replace",
  },
  {
    id: "worker-entry",
    realm: "worker",
    source: { kind: "loose-worker", path: workerBundlePath },
    literal: "pQo=new LEt",
    operation: "insert",
    side: "before",
    symbol: "LEt",
  },
];
