---

type: Plan
title: Author workflow
description: Project shape, build outputs, tooling, hot reload, debugging and author-facing conventions.
status: draft
sources:

- id: vite
  resource: https://vite.dev/blog/announcing-vite8
- id: project-tools
  resource: ../../package.json

---

# Author workflow

The mod is an ordinary TypeScript project with typed code entry points and editable data folders. A UI-only change can consist of a manifest, a UI definition and one component. The native game hosts the UI, so the author starts from a component or editable screen and the framework handles mounting. A data-only mod can use a manifest and JSON records.

## Proposed project shape

```text
treasuryTools/
  package.json
  pnpm-lock.yaml
  modkit.config.ts
  tsconfig.json
  src/
    ui.ts
    treasuryPage.tsx
    treasuryBadge.tsx
    styles.css
    simulation.ts
  data/
    countries/
      switzerland.json
```

```ts
import { defineMod } from "@geoplanetical-modkit/sdk";

export default defineMod({
  id: "treasury-tools",
  version: "0.1.0",
});
```

`defineMod` declares package identity, game compatibility and mod dependencies. The CLI discovers the optional `src/ui.ts` definition, typed hook exports from `src/simulation.ts` and authored files under `data/`. It generates the typed module imports and game-facing manifest. Moving a page file updates an ordinary import, and gameplay handlers can be re-exported from smaller modules. Data folders mirror the editable vanilla reference catalogs and are loaded directly through their schemas. See [Data](data.md).

### Typed entry points

```ts
// src/ui.ts
import { defineUi } from "@geoplanetical-modkit/sdk/ui";
import { routes } from "./routes";

export default defineUi({ routes });
```

```ts
// src/simulation.ts
import type { simulationHooks } from "@geoplanetical-modkit/sdk/simulation";

export const onTreasuryChanged: simulationHooks["onTreasuryChanged"] = (
  { countryKey, beforeBn, afterBn },
  { news },
) => {
  if (beforeBn < 20_000 && afterBn >= 20_000) {
    news.publish({ key: "treasuryMilestone", countryKey });
  }
};
```

These are proposed contracts. Each code entry builds its own graph. The UI graph produces renderer code and CSS. The simulation graph produces worker code with the discovered [lifecycle hooks](lifecycle.md). The data loader validates catalog records and includes the authored files and assets in the game package. The CLI checks supported export names, hook types, realm-specific imports and JSON schemas. Put reusable pure helpers and contracts in shared files when both contexts can use them. The manifest is evaluated by the author tool. Worker handlers and Solid components execute only in their respective game runtimes.

This approach grows naturally from the scratch `routes.ts` array. Use [Game UI](game-ui.md) and [Routing](routing.md) to see how pages connect.

## Commands and build

Retain `geomodkit init` and `geomodkit dev`. Use Gunshi for command parsing and Ansis for terminal output, as in the scratch CLI. Propose `geomodkit check` for types, entry contracts and target diagnostics, and `geomodkit build` for a publishable artifact. Keep installer repair and uninstall scoped to ModKit. See [Runtime and compatibility](runtime-compatibility.md). Players use the packaged runtime and the game manager. Steam upload and dependency behavior need their own acceptance tests.

Use the proved Vite 8 and Rolldown pipeline for author builds and the Solid 2 plugin for JSX. Set `jsx: "preserve"` and `jsxImportSource: "@solidjs/web"` so the Solid transform and editor types agree. Use normal CSS through the Vite build and support Tailwind directly in the standard template. Build a Chromium entry for UI and an Electron-worker entry for simulation. Emit compiled JS, CSS, assets, manifest metadata and a dependency inventory. Keep production TypeScript declarations and source maps as separate build/debug concerns. Build settings target the embedded game runtimes, using the platform and version policy in [Runtime and compatibility](runtime-compatibility.md). For dependency packaging see [Shared JavaScript dependencies](shared-libraries.md).

Vite 8 uses Rolldown for bundling. Type checking remains a separate CLI concern so author errors can be reported even when the transform can emit JavaScript. See the [Vite 8 release notes](https://vite.dev/blog/announcing-vite8).

## Development loop

The game loads a compiled local package on launch. While `geomodkit dev` runs, edit the real project in place. The CLI watches source, compiles affected entries and publishes a complete artifact before the runtime swaps it in. Keep the last working artifact on a build failure and identify the file and error. UI updates should preserve navigation and compatible selection state, dispose the old mount and keep the campaign running. The scratch runner rebuilds and remounts UI. State retention across arbitrary component changes is a future refinement. Data and simulation changes have a clearly reported reload boundary, ordinarily reopening the campaign or starting a new one. Generated hooks only change at the runtime repair or upgrade boundary.

Use a configurable or measured debounce to coalesce editor write bursts. The scratch 100 ms author-side delay and 75 ms game-side delay are tunable. They are separate from economy certification and campaign loading time. A real UI edit should only rebuild and publish the affected development output where feasible.

Show renderer console messages and build errors in the dev terminal with mod attribution and source locations where available. Retain Chromium DevTools for object inspection, stack traces and performance. Scratch Windows DevTools supports **Ctrl+Shift+I** and `geomodkit devtools` through the game console opened by **Ctrl+Shift+O**. Chromium's Dock side control decides whether DevTools docks or opens separately. Worker diagnostics currently go to the game's log. Bringing attributed worker errors into the dev terminal is a proposed improvement. Use a local transport appropriate to each supported platform. See [Prototype evidence](prototype-evidence.md).

## Discoverability

Publish supported game versions, screen and slot IDs, what they receive, source templates and small end-to-end examples in online docs. An author or coding agent should follow the same project shape and registration pattern from those examples. Validate contributed targets against the selected build and give actionable messages for misspelled IDs or missing slots. Keep TypeScript types for authored contracts and a focused set of supported APIs. Use documentation and runtime validation for the wider game catalog. The planned workflow relies on the published catalog for discovery.

The first author workflow passes when a clean project can create its first widget, type-check, edit it live and produce a compiled artifact. A second author should be able to follow the same example and use a typed dependency without inventing another entry layout.
