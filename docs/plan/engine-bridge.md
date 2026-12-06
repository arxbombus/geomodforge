---

type: Plan
title: Engine and bridge
description: Bootstrap, package activation, the game integration bindings and the boundary between the SDK and native execution.
status: draft
sources:

- id: scratch-bridge
  resource: "Local ModKit playground/installed, especially patch_game.py, main.cjs, renderer.tsx, stock-market.tsx and worker-hook.js."
- id: installed-game
  resource: "Geoplanetical 1.2.2 renderer, Electron main and preload, native simulation host and mod registry."

---

# Engine and bridge

The ModKit engine is the in-game runtime that loads the selected packages, checks their registrations and connects them to the game's existing lifecycle. Its bridge consists of the actual calls, events and data transfers at the Electron main, renderer and simulation worker boundaries. Public SDK calls depend on that bridge. They should keep their semantics across supported game builds even when the adapter changes.

```mermaid
flowchart LR
  installer["One-time installer"] --> main["Electron main and package activation"]
  main --> renderer["Game renderer and Solid mounts"]
  main --> worker["Native simulation worker and ModKit registrations"]
  renderer <-->|"Native views, commands and events"| worker
  worker --> save["Campaign snapshot and mod state"]
```

## What runs where

| Layer                        | Entry and work                                                                                                                                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installer                    | Select an adapter for the verified executable, archive and worker. Install the minimum bootstrap hooks and record matching recovery information. Runs only for install, repair or upgrade.                 |
| Electron main                | Start the installed engine alongside normal game startup. Read compiled packages already discovered by the game, use the native manager's enabled state and coordinate local file I/O and dev diagnostics. |
| Preload and renderer adapter | Expose the small bridge needed by the renderer, attach to native navigation and screen lifecycle, and hand mounts and typed session clients to the renderer engine.                                        |
| Simulation adapter           | Attach at native worker bootstrap and registration seams. Execute scenario loading, gameplay rules, queries, commands and save adapters in the game's worker session.                                      |
| ModKit SDK                   | Marshal supported calls and expose typed data and registration shapes. Mod code imports these stable contracts.                                                                                            |

The installed bootstrap is shared. On each game launch the runtime reads the enabled packages and registers their compiled entries with the appropriate context. The adapter wires known native worker entry points at installation or repair. Use the existing simulation host request mechanism when it provides the needed contract. The experimental loader crossed from Electron main to the renderer to evaluate a compiled UI artifact, and the patched native worker loaded a separate compiled simulation entry. The production bridge needs the same context boundaries with a versioned package protocol and reliable activation and teardown. See [Prototype evidence](prototype-evidence.md).

## Binding families

| Binding family               | Native seam to validate                                                                                        | Public effect                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bootstrap and capabilities   | Game main, preload and worker entry.                                                                           | Select a compatible adapter, expose available features and start the two runtime sides.                                                                  |
| Mod discovery and activation | Native registry, settings, catalogue and Workshop staging.                                                     | Resolve the enabled graph in Manage Mods and activate compatible packages in order.                                                                      |
| Navigation and mounts        | Native route, build, refresh and leave hooks for named screens.                                                | Insert widgets, mount replacement pages and open [typed native and mod routes](routing.md) with correct focus and cleanup.                               |
| Views and commands           | Native session client, view snapshots, subscriptions and worker command commit.                                | Read typed live projections or request a validated operation in the authority that owns it.                                                              |
| Domain and rule hooks        | Native lifecycle events and facts, approved effect dispatch or a verified rule invocation.                     | Discover typed handler exports and dispatch them through the matching [lifecycle phase](lifecycle.md). Use verified targeted hooks for deeper overrides. |
| Data and checkpoint          | Native catalog discovery, scenario assembly, day-zero load and certification.                                  | Compose or replace data and reuse a solved checkpoint for compatible inputs.                                                                             |
| Geography and systems        | Globe construction, scene layers, province picking, geographic indexes, clock and worker system registrations. | Use the selected world, map provider and simulation systems. See [Scenarios and total conversions](total-conversions.md).                                |
| Save and restore             | Native worker snapshot and mod-state capture and restore.                                                      | Persist private mod state, migrate it and expose agreed state through owner APIs.                                                                        |
| Development                  | Local artifact publication, renderer reload, log forwarding and DevTools.                                      | Give authors build feedback and live UI iteration.                                                                                                       |

This is the target inventory. Ship only verified bindings for the first slices. A screen target needs its concrete lifecycle and mount contract, and a worker command needs its argument schema, unit, failure behavior and commit boundary. Record those facts in adapter tests and publish only the supported public surface. See [Public API and simulation](public-api.md), [Game UI](game-ui.md), and [Bindings and generator](bindings-generator.md).

## Activation and session consistency

Resolve identities, version constraints and required capabilities before running mod entries. Retain the game's code-mod consent in the manager. Stage discovered lifecycle handlers and explicit capability registrations in dependency order, then publish them to the appropriate runtime after validation. A gameplay provider exports its API during setup. The runtime discovers JSON contributions and validates them against provider contracts before initialization or migration uses the composed catalog. Resolve the active scenario and validate replacement catalogs, geometry and system dependencies before the renderer and worker initialize world-bound state. Keep per-campaign registrations and subscriptions bound to that campaign's session identity.

A command travels from the renderer SDK through the native session client to the worker. The adapter validates the active session, mod ownership and arguments, delegates to the right native or mod-owned operation, and returns a typed receipt. UI updates follow the committed result. Reads should coalesce compatible subscriptions and scoped update work. Ignore stale responses after navigation, hot reload or campaign changes. Game writes and storage changes need a defined commit path and retry semantics to avoid duplicate rewards.

On UI hot reload, stage the new artifact and replace mounts while preserving compatible navigation state. On close or campaign change, retire subscriptions, timers and listeners and release mod capabilities for the old session. Simulation and scenario changes have explicit restart or reload boundaries. Report the named unavailable mod or binding and reason in the manager and dev log. Avoid loading a partial registration that leaves a save with mismatched commands, state or rules.

## First engine verification

Install once on a known Windows build, then load two compiled mods into one game session. Open a native page with a contribution, switch it to the selected replacement and use a new shortcut route. Verify that a typed treasury command reaches the actual ledger and that a worker event returns to interested consumers. Reload the UI and reopen a save to verify ownership and teardown separately. Exercise absent and failing providers as well as the working path. Once these boundaries work end to end, use a second real game build to evaluate generated bindings.
