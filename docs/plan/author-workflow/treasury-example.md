---

type: Plan
title: Treasury example
description: The first-gate treasury project, including its UI and worker code.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/author-workflow.md, candidate B against baseline 7348fc4."
- resource: ".agent-workspace/arena/plan-review-2.md, template contract corrections."

---

# Treasury example

## The package that passes the first gate

The author runs `geomodkit init treasury-tools`, edits `modkit.config.ts`, `src/ui.ts`, `src/treasury-page.tsx`, `src/simulation.ts`, `src/styles.css` and `locales/en.json`, then runs `geomodkit check` and `geomodkit build`. The config declares ID treasury-tools, version 0.1.0, target Windows adapter capability treasury v1 and the desired worker/renderer contributions. Config is evaluated on the author's machine. Discover the two conventional source entries; data-only packages can omit both. Resolve declared exports via the TypeScript program, including re-exports. Check allowed hook signatures and cross-realm imports; fail on misspelled hooks or missing capabilities. Build the Solid 2 TSX UI using the matching Solid transform, Vite/Rolldown, CSS or Tailwind and one compatible runtime-owned Solid instance; use named ESM exports from the components package. Compile the worker to a self-contained classic script that registers against native geo. Validate the emitted artifact in its declared realm with its actual runtime syntax target.

A3 compiles two minimal renderer fixtures against the shared host component. Once the session client, Button and route are available, A4 generates the complete treasury project from the CLI and type-checks it against the built SDK and component declarations using strict TypeScript settings. A5 uses its compiled notice handler and English locale entry for notices.milestone. The route definitions come from [Routing](../routing.md#declare-a-destination-and-open-it).

```ts
// src/ui.ts
import { defineUi } from "@geoplanetical-modkit/sdk/ui";
import { routes } from "./routes";

export default defineUi({ routes });
```

```tsx
// src/treasury-page.tsx
import { Button } from "@geoplanetical-modkit/components";
import { useTreasury } from "@geoplanetical-modkit/sdk/ui";

export default function TreasuryPage() {
  const treasury = useTreasury();
  return (
    <section aria-label="Treasury">
      <output>{treasury.balanceBn() ?? "Loading"} bn</output>
      <Button disabled={treasury.pending()} onClick={() => treasury.adjustBn(1)}>
        Add 1 bn
      </Button>
      <p role="status">{treasury.statusText()}</p>
    </section>
  );
}
```

```ts
// src/simulation.ts
import type { simulationHooks } from "@geoplanetical-modkit/sdk/simulation";

export const onTreasuryChanged: simulationHooks["onTreasuryChanged"] = (
  { countryKey, beforeBn, afterBn },
  { news },
) => {
  if (beforeBn < 20_000 && afterBn >= 20_000) {
    news.publish("notices.milestone", { countryKey, balanceBn: afterBn });
  }
};
```

The generated entry registers the selected treasury capability's native read/adjust/set command wrappers, typed callbacks and locale key. Mounting the route obtains the active session client, reads the player ledger, and subscribes to committed invalidations while visible. Clicking adds one billion through the path in [Engine and bridge](../engine-bridge.md); the returned committed amount replaces the projection. Full demo controls include a validated amount field, subtract and set-to-target, error/pending text and a close action. Input focus stays on the field when the player types speed keys. The runtime provides the menu/route opener for the active mod. Unit strings, initial pending view and ledger failures appear in the UI.
