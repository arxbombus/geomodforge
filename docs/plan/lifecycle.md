---

type: Plan
title: Lifecycle hooks
description: Native code-mod hooks, typed author entry points and proposed scheduling, ownership and ordering.
status: draft
sources:

- id: native-hooks
  resource: "Installed Geoplanetical 1.2.2, resources/mod-kit/modding.txt, example-script/main.js and simulation-worker mod script dispatcher."
- id: on-actions
  resource: https://github.com/Victoria-3-Modding-Co-op/Modding-Digests/blob/main/documentation/types/on_actions.md

---

# Lifecycle hooks

Make lifecycle hooks a core part of ModKit. Paradox's on-actions give mods a named point where the engine calls them, either for a specific event or a periodic pulse. Several mods can attach behavior to that point and use the scope passed by the engine. Use that idea for typed JavaScript hooks, with explicit event timing, scope, ordering and ownership. Named hooks should serve common gameplay extensions, and targeted adapters can add deeper capabilities as needed. See the [Victoria 3 on-actions reference](https://github.com/Victoria-3-Modding-Co-op/Modding-Digests/blob/main/documentation/types/on_actions.md).

## What Geoplanetical already supports

The installed 1.2.2 code-mod API already exposes `geo.on(...)`. Its dispatcher accepts the following lifecycle names, with a separate fact subscription path.

| Native hook                   | When it runs                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `geo.on("start", fn)`         | On first activation of that mod in a campaign, including a new campaign. This is where the mod can seed its saved state.                    |
| `geo.on("load", fn)`          | When loading state stored under another version of that mod. Use it for migration. Reloads of the same version skip this handler.           |
| `geo.on("day", fn)`           | Each game day, after the daily AI reactions and before the player decision stage.                                                           |
| `geo.on("month", fn)`         | On the day the month closes, after the close. The inspected mod dispatcher calls the daily handler before the monthly handler for that mod. |
| `geo.on("fact", pattern, fn)` | When relevant worker facts are delivered to mod handlers. The official example listens for `world.law_changed`.                             |

The shipped API has no weekly subscription. A ModKit weekly hook would be a derived simulation pulse. It belongs in the worker, where the calendar and advancement are known.

## Author-facing contract

The engine always needs to bind callbacks to a phase, mod ID and session. ModKit can generate that registration from a conventional worker entry and its typed named exports. An author writing a periodic effect can implement a function directly. A data-only mod skips the worker entry entirely.

```ts
// src/simulation.ts
import type { simulationHooks } from "@geoplanetical-modkit/sdk/simulation";
import { updateSupplyProgress } from "./supplyProgress";

export const onWeekClosed: simulationHooks["onWeekClosed"] = (context) => {
  updateSupplyProgress(context);
};
```

Here `onWeekClosed` is a proposed ModKit export. The author gets typed arguments, the loader discovers the handler, and the worker invokes it for the owning mod. An entry may re-export handlers from focused files. Keep an explicit setup hook or publication API for a mod that declares its own commands, capabilities, systems or subscriptions with parameters. Those declarations need identity and validation. Ordinary lifecycle callbacks follow one convention.

## Phase and scheduling rules

- Bind mod lifecycle separately from game lifecycle. Document first mod activation, each campaign open, mod-state upgrade and campaign close as their own events. Map them onto verified native hooks and adapter phases.
- Start with verified daily, monthly and fact hooks. Implement weekly against the chosen campaign calendar and document the anchor. An initial contract can be every seven completed simulation days relative to campaign start. Advance in game time and dispatch at a defined worker phase once per crossed boundary. Derive or restore the scheduler's cursor from committed campaign state so a reload does not re-fire the last pulse. Test accelerated and batched advancement, save/load on a boundary and a day that also closes the month before publishing the ordering guarantee.
- Each pulse identifies its scope, such as campaign-wide or one country. Dispatch in dependency order with the active load order as a tiebreaker. Document the phase where reads see committed values and how writes enter the native command or effect path. Handle handler failures without publishing a partially initialized provider.
- Use named facts where possible for immediate changes such as laws, ownership or a treasury threshold. Use periodic hooks for work that actually needs a cadence. Lifecycle handlers are the default extension mechanism. Scenario providers and targeted binding replacements cover deeper integration. See [Public API and simulation](public-api.md) and [Engine and bridge](engine-bridge.md).
