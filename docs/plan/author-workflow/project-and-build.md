---

type: Plan
title: Project and build
description: Project layout, typed entry points, build commands and catalog discovery.
status: draft
sources:

- id: vite
  resource: https://vite.dev/blog/announcing-vite8
- id: project-tools
  resource: ../../../package.json

---

# Project and build

The layout below is an earlier authoring proposal. Use the [accepted Gate A scope](../implementation-sequence.md#gate-a-seeds) for implementation.

## Proposed project shape

```text
treasury-tools/
  package.json
  pnpm-lock.yaml
  modkit.config.ts
  tsconfig.json
  src/
    routes.ts
    route-refs.ts
    ui.ts
    treasury-page.tsx
    treasury-badge.tsx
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

`defineMod` declares package identity, game compatibility and mod dependencies. The CLI discovers the optional `src/ui.ts` definition, typed hook exports from `src/simulation.ts` and authored files under `data/`. It generates the typed module imports and game-facing manifest. Moving a page file updates an ordinary import, and gameplay handlers can be re-exported from smaller modules. Data folders mirror the editable vanilla reference catalogs and are loaded directly through their schemas. See [Data](../data.md).

### Typed entry points

```ts
// src/ui.ts
import { defineUi } from "@geoplanetical-modkit/sdk";
import { routes } from "./routes";

export default defineUi({ routes });
```

```ts
// src/simulation.ts
import type { simulationHooks } from "@geoplanetical-modkit/sdk";

export const onTreasuryChanged: simulationHooks["onTreasuryChanged"] = (
  { countryKey, beforeBn, afterBn },
  { news },
) => {
  if (beforeBn < 20_000 && afterBn >= 20_000) {
    news.publish("notices.milestone", { countryKey, balanceBn: afterBn });
  }
};
```

These are proposed contracts. Each code entry builds its own graph. The UI graph produces renderer code and CSS. The simulation graph produces worker code with the discovered [lifecycle hooks](../lifecycle.md). The data loader validates catalog records and includes the authored files and assets in the game package. The CLI checks supported export names, hook types, realm-specific imports and JSON schemas. Put reusable pure helpers and contracts in shared files when both contexts can use them. The manifest is evaluated by the author tool. Worker handlers and Solid components execute only in their respective game runtimes.

This approach grows naturally from the scratch `routes.ts` array. Use [Game UI](../game-ui.md) and [Routing](../routing.md) to see how pages connect.

## Commands and build

Gate A wires author build and development and player installation, status and restore through the built [ModKit CLI](../cli.md). Players activate mods through Manage Mods. Gate F qualifies player distribution and the native Workshop flow.

Use the proved Vite 8 and Rolldown pipeline for author builds and the Solid 2 plugin for JSX. Set `jsx: "preserve"` and `jsxImportSource: "@solidjs/web"` so the Solid transform and editor types agree. Use normal CSS through the Vite build and support Tailwind directly in the standard template. In Gate A, compile the named page and optional style using the runtime linkage, and emit them with the exact runtime-owned worker recipe and native metadata. Authored worker builds start at D and authored content at E. Keep production TypeScript declarations and source maps as separate build/debug concerns. Build settings target the embedded game runtimes, using the platform and version policy in [Runtime and compatibility](../runtime-compatibility.md). For dependency packaging see [Shared JavaScript dependencies](../shared-libraries.md).

Vite 8 uses Rolldown for bundling. Type checking remains a separate CLI concern so author errors can be reported even when the transform can emit JavaScript. See the [Vite 8 release notes](https://vite.dev/blog/announcing-vite8).

## Discoverability

Publish supported game versions, screen and slot IDs, what they receive, source templates and small end-to-end examples in online docs. An author or coding agent should follow the same project shape and registration pattern from those examples. Validate contributed targets against the selected build and give actionable messages for misspelled IDs or missing slots. Keep TypeScript types for authored contracts and a focused set of supported APIs. Use documentation and runtime validation for the wider game catalog. The planned workflow relies on the published catalog for discovery.

Gate A qualifies an external TSX project that builds and live-edits one named page and a second independent panel on the same install. Gate D qualifies typed provider dependencies.
