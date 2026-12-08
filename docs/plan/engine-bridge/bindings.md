---

type: Plan
title: Binding families
description: Native integration points, public effects and adapter validation requirements.
status: draft
sources:

- id: installed-game
  resource: "Geoplanetical 1.2.2 renderer, Electron main and preload, native simulation host and mod registry."

---

# Binding families

| Binding family | Native seam to validate | Public effect |
| --- | --- | --- |
| Bootstrap and capabilities | Game main, preload and worker entry. | Verify the build matches the release bindings, expose available features and start the two runtime sides. |
| Mod discovery and activation | Native registry, settings, catalogue and Workshop staging. | Resolve the enabled graph in Manage Mods and activate compatible packages in order. |
| Navigation and mounts | Native route, build, refresh and leave hooks for named screens. | Insert widgets, mount replacement pages and open [typed native and mod routes](../routing.md) with correct focus and cleanup. |
| Views and commands | Native session client, view snapshots, subscriptions and worker command commit. | Read typed live projections or request a validated operation in the authority that owns it. |
| Domain and rule hooks | Native lifecycle events and facts, approved effect dispatch or a verified rule invocation. | Discover typed handler exports and dispatch them through the matching [lifecycle phase](../lifecycle.md). Use verified targeted hooks for deeper overrides. |
| Data and checkpoint | Native catalog discovery, scenario assembly, day-zero load and certification. | Compose or replace data and reuse a solved checkpoint for compatible inputs. |
| Geography and systems | Globe construction, scene layers, province picking, geographic indexes, clock and worker system registrations. | Use the selected world, map provider and simulation systems. See [Scenarios and total conversions](../total-conversions.md). |
| Save and restore | Native worker snapshot and mod-state capture and restore. | Persist private mod state, migrate it and expose agreed state through owner APIs. |
| Development | Local artifact publication, renderer reload, log forwarding and DevTools. | Give authors build feedback and live UI iteration. |

This is the target inventory. Ship only verified bindings for the first slices. A screen target needs its concrete lifecycle and mount contract, and a worker command needs its argument schema, unit, failure behavior and commit boundary. Record those facts in adapter tests and publish only the supported public surface. See [Public API and simulation](../public-api.md), [Game UI](../game-ui.md), and [Bindings and generator](../bindings-generator.md).
