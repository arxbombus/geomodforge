---

type: Plan
title: Public API and simulation
description: Typed views, commands, events, worker hooks and future rule replacement.
status: draft
sources:

- id: game-api
  resource: "Installed Geoplanetical 1.2.2, renderer and simulation-worker bundles, public code mod guide and example SDK."

---

# Public API and simulation

Publish a ModKit SDK that authors import from TypeScript. Expose supported concepts through stable names and an explicit boundary between UI and simulation entry points. ModKit imports are the public authoring contract. A future convenience `geo` namespace can expose those same typed capabilities. The existing game's `geo` API remains a source of useful native contracts. In the installed game, its code-mod layer already has lifecycle handlers, facts, commands, rule terms, a data-driven `geo.page` and persistent `geo.state`. Confirm each native operation, payload and supported version before making a ModKit promise about it.

| Interface         | Author experience                                                                  | Runtime owner                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| View              | Read a typed snapshot or observe updates, for example `useTreasury().balanceBn()`. | Renderer projects worker-owned data through a session client.                                   |
| Command           | Request a typed action and receive result or error, for example `adjustBn(1)`.     | Worker validates and commits through the native simulation path.                                |
| Event             | React to facts or lifecycle transitions, for example a treasury change.            | Worker delivers committed events in a documented order.                                         |
| Public capability | Read a named view or request an action owned by a required mod.                    | Provider exposes a versioned contract. See [Mod dependencies and submods](mod-dependencies.md). |

```tsx
import { useTreasury } from "@geoplanetical-modkit/sdk";
import { Button } from "@geoplanetical-modkit/components";

export default function TreasuryBadge() {
  const treasury = useTreasury();
  return <Button onClick={() => treasury.adjustBn(1)}>{treasury.balanceBn()} bn</Button>;
}
```

Views and commands carry serializable values across the process boundary. A renderer consumer reads a snapshot or signal. It changes the world by submitting a command. The worker remains authoritative for the balance, ledger and game consequences. In the prototype, the command posts actual credits and debits through the native ledger, including **Set** in billions, and the milestone logic emits native news on crossing 20,000 bn from below. Keep that scenario as the first public API contract test. See [Prototype evidence](prototype-evidence.md).

The game already routes snapshot, subscription and domain calls through `view.snapshot`, `view.subscribe` and `domain.call` in the inspected build. Start by adapting a few useful views and commands with verified payloads, units, access rules and invalidation. Centralize subscriptions and refcount consumers. Native subscriptions are keyed by view ID, so two different parameter sets can overwrite each other. Use snapshots for parameter variants until multiplexing is verified. Reject stale responses after navigation or campaign changes and invalidate views when a command commits. Treat user-facing state like busy and error as shared composable behavior where several consumer screens need it.

## Mod-owned gameplay

Use typed lifecycle exports for normal worker behavior. Publish mod-owned views, commands, effects and capabilities through explicit setup declarations where they need identity and validation. A law feature can provide JSON definition data, compute support in the worker and expose a reader for the UI. A focus-tree mod can own prerequisites and progress and grant effects when the worker validates completion. Authors write derived presentation in Solid, while game rules and their side effects use the simulation boundary. See [Lifecycle hooks](lifecycle.md) and [Typed entry points](author-workflow.md#typed-entry-points).

When useful, expose named rule terms and effects before raising the level of integration. A supported approval term can add military strength into the calculation through a documented native or ModKit seam. Setting a custom display score alone would leave every other consumer of approval using the old computation. Removing interest-group support entirely changes the actual algorithm. That requires an identified seam within the calculation, or replacement of the whole relevant function if the contribution is inline.

Treat whole-function replacement as a later adapter capability. Patch only selected native call sites or declarations and dispatch through documented typed hooks. The adapter owns each patch. If later versions support `before`, `after`, `around` or `replace`, define ordering, access to the original operation, receiver/argument/result preservation and how conflicting replacements are reported. Combinations without a defined composition rule require an explicit winner or a conflict error. Verify a read or additive extension first, and then exercise one targeted replacement with a real game consumer. Game updates and unsupported hooks follow [Runtime and compatibility](runtime-compatibility.md).

Publish capability and version checks where a mod can make a meaningful fallback choice. Deprecate and migrate verified contracts at the SDK boundary, while handling minified identifiers and native signatures inside build adapters. Explain unavailable behavior in terms of the feature and game build the player can identify.
