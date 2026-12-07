---

type: Plan
title: Treasury example
description: Earlier treasury example with proposed UI and worker code.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/author-workflow.md, candidate B against baseline 7348fc4."
- resource: ".agent-workspace/arena/plan-review-2.md, template contract corrections."

---

# Treasury example

This earlier treasury example records desired author ergonomics. The [accepted Gate A scope](../implementation-sequence.md#gate-a-seeds) covers read and positive credit through a canonical worker and one named page. Set, debit, authored scripts and news hooks remain later proposals.

## Earlier example

This earlier proposal sketches future authoring. Gate A uses one named page and the runtime-owned worker recipe.

```ts
// src/ui.ts
import { defineUi } from "@geoplanetical-modkit/sdk";
import { routes } from "./routes";

export default defineUi({ routes });
```

```tsx
// src/treasury-page.tsx
import { Button } from "@geoplanetical-modkit/components";
import { useTreasury } from "@geoplanetical-modkit/sdk";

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

The generated entry registers the selected treasury capability's native read/adjust/set command wrappers, typed callbacks and locale key. Mounting the route obtains the active session client, reads the player ledger, and subscribes to committed invalidations while visible. Clicking adds one billion through the path in [Engine and bridge](../engine-bridge.md); the returned committed amount replaces the projection. Full demo controls include a validated amount field, subtract and set-to-target, error/pending text and a close action. Input focus stays on the field when the player types speed keys. The runtime provides the menu/route opener for the active mod. Unit strings, initial pending view and ledger failures appear in the UI.
