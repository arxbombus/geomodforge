---

type: Plan
title: Scope and architecture
description: Product goals, runtime boundaries, package responsibilities and release assumptions.
status: draft
---

# Scope and architecture

The framework should let an author change a label, inject a widget, replace or remove one game page, add a new screen, edit or replace data catalogs, or add systems such as laws with population support or an original focus-tree framework. Follow the Paradox modding principles of editable reference data, predictable folder conventions, named lifecycle hooks and reusable systems. A total conversion should be able to select a new world, map, date, catalogs, systems and UI. A historical Earth scenario and a small fictional world are separate proofs of that goal. See [Data](data.md), [Lifecycle hooks](lifecycle.md) and [Scenarios and total conversions](total-conversions.md).

There is one player-facing install for the ModKit runtime. A compatible Workshop mod is a compiled package that appears in the game's **Manage Mods** screen and participates in the same activation and dependency decisions as other mods. Author tools run on the author's machine. Keep the game's navigation, rendering shell and simulation process in place. Insert a renderer bridge and a simulation adapter at verified integration points and prefer native extension points when they cover the required behavior.

## Runtime responsibilities

| Owner                        | Responsibility                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Installer and build adapter  | Detect a supported game build, install or repair the required hooks, and retain a matching recovery path.                     |
| Game's Electron main process | Coordinate lifecycle and local I/O, discover packages through the game, and bridge development-only interactions.             |
| Renderer runtime             | Own UI contributions, routes, session-scoped reactive projections and rendering cleanup. Solid mounts within the game window. |
| Simulation runtime           | Register gameplay handlers and data effects, execute through the native worker and retain authoritative campaign state.       |
| Scenario runtime             | Resolve the active world and its catalogs, then bind its supported simulation systems and map renderer.                       |
| SDK                          | Publish typed contracts and a small stable mod-author API, with distinct renderer and simulation entry surfaces.              |
| Components package           | Supply reusable Solid primitives and game-styled components with consistent behavior and customization.                       |
| `geomodkit` CLI              | Bootstrap projects, check sources, build packages, and deliver development updates.                                           |

The SDK and components are packages with distinct public responsibilities. The installer, runtime adapter and CLI can be internal packages or executable targets as the repository layout takes shape. Follow the smallest boundary that preserves the two in-game runtime environments and the one-way dependency from authoring tools to published contracts. Document public package choices before publishing names and exports. The concrete entry and lifecycle paths are in [Engine and bridge](engine-bridge.md).

## Composition and performance

Treat compatibility as an interface. Give each mod an identity, load dependencies before consumers, expose mod-owned capabilities and state through explicit contracts, and diagnose competing replacement claims. Distinct contributions should compose without a global injection order deciding gameplay or UI by accident. See [Mod dependencies and submods](mod-dependencies.md) and [Game UI](game-ui.md).

Lazy-mount UI as screens become active, reuse the game's worker views and updates, bound reactive work to changed data, and release subscriptions when consumers close. Solid is the chosen UI runtime because it combines JSX and fine-grained updates with direct DOM rendering. It runs on the game renderer thread and uses normal Chromium layout and painting. React and Preact would add their own rendering runtime, and Svelte would use a different authoring model. Browser benchmarks informed the discussion, while the acceptance test is frame time, startup and memory measured in the actual game. Set budgets from measured baselines before advertising performance.

The [prototype evidence](prototype-evidence.md) establishes a working starting point. The [implementation sequence](implementation-sequence.md) defines what must be verified for distribution and public compatibility.
