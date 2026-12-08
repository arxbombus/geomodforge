---

type: Plan
title: Routing
description: Config-based routes, typed navigation within and between mods, and adapter-backed links into native screens.
status: draft
sources:

- id: solid-router
  resource: https://docs.solidjs.com/routing/solid-router/setup
- id: solid-two
  resource: https://github.com/solidjs/templates/blob/main/solid-v2/basic/README.md
- id: native-routes
  resource: "Geoplanetical 1.2.2 renderer app.bundle.js, module.open destinations and Finance stocks subview."

---

# Routing

Keep a game-owned navigation boundary and register mod routes with a typed config. The scratch `routes.ts` already maps a path and shortcut to a component. Grow that into route definitions with stable names, typed parameters, availability checks and host lifecycle. A route ID identifies a destination and its contract. The host owns opening, closing, back navigation, focus return and the currently active campaign context.

The initial host can dispatch named routes to existing mount surfaces. Solid 2 can use `@solidjs/router`, and its `memoryHistory` is a candidate for nested navigation inside a mod-owned window. Test that choice against the game host's history and mount lifecycle before adding it to the framework. Browser location and the game's navigation stay independent of a library router. See the [Solid 2 template](https://github.com/solidjs/templates/blob/main/solid-v2/basic/README.md) and [router setup with `memoryHistory`](https://docs.solidjs.com/routing/solid-router/setup).

## Declare a destination and open it

Use namespaced IDs for mod routes, such as `treasury-tools/treasury`. The owning mod can publish a lightweight route reference containing the ID and a parameter schema. Keep route references importable without loading components. A registered route pairs that reference with a Solid component in `routes.ts`. The author's UI registration can simply use `defineUi({ routes })`. The following names are proposed.

```ts
// route-refs.ts
import { defineRouteRef } from "@geomodforge/sdk";

export const treasuryRoute = defineRouteRef("treasury-tools/treasury");
```

```ts
// routes.ts
import { defineRoute } from "@geomodforge/sdk";
import TreasuryPage from "./treasury-page";
import { treasuryRoute } from "./route-refs";

export const routes = [
  defineRoute({
    ref: treasuryRoute,
    component: TreasuryPage,
    shortcut: "Ctrl+Shift+L",
  }),
];
```

Omitting the parameter schema declares a route with no parameters. This later routing example uses a parameterless reference and resolves the current player from its campaign session. A shared reference is more useful than a central union of every route ID in the game or Workshop. Geo ModForge can also resolve a name at runtime for data-driven links. Those links use the same ownership, validation and availability rules.

| Destination | Example | Availability |
| --- | --- | --- |
| Same mod | `navigate(treasuryRoute)` | Import the local reference. The host validates the arguments and opens the registered component. |
| Another mod | `navigate(focusTreeRoute, { countryKey: "756" })` | Import the provider's published route reference. Declare the provider in `requires`, or as optional when the caller has a fallback. |
| Native game | `navigate(gameRoutes.stockMarket)` | Import the supported native reference. The build adapter maps it to the existing game navigation address. |

The provider's route reference can come from a small author package that ships its declarations and a serializable route descriptor. Its registered component and lifecycle come from the enabled runtime mod. Check mod version and route capability at runtime. For optional or data-driven links, return a structured result for a missing destination, bad parameters, a screen unavailable in the current campaign or an unsupported game build. A caller can hide an optional action or display the reason. See [Mod dependencies and submods](mod-dependencies.md).

## Native navigation and replacement

The inspected game already uses a `module.open` destination for Finance → Stock market with module ID `finance` and subview `stocks`. The scratch experiment exercised that tab's native mount and replacement. A release binding can adapt the verified native navigation action to a public route reference. A mod that requires this route can declare a game capability requirement in its metadata. The native adapter supplies that capability when verified on the supported build. Map only the supported game destinations with a confirmed parameter contract. Runtime catalog checks and docs can cover additional names as adapters are verified.

Opening a native destination with an active page replacement should resolve to the selected replacement while retaining the same destination and back behavior. Validate campaign-specific arguments against the active world so links with a deleted country or unavailable market fail predictably. Keep disposable route state and listener cleanup tied to the same game session and mount.

Test links within one mod, a link into a required provider, an optional provider missing or too old, and a link into Stock Market with and without a replacement. Verify that closing and reopening returns focus and consumes only the active mount's subscriptions. Repeat native routing checks after regenerating bindings for a new supported build.
