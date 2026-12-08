---

type: Plan
title: Scope and architecture
description: Product goals, runtime boundaries, package responsibilities and release assumptions.
status: stable
sources:

- resource: "Git b528828:docs/plan/architecture.md, scope and runtime responsibilities."

---

# Scope and architecture

The framework should let an author change a label, inject a widget, replace or remove one game page, add a new screen, edit or replace data catalogs, or add systems such as laws with population support or an original focus-tree framework. Follow the Paradox modding principles of editable reference data, predictable folder conventions, named lifecycle hooks and reusable systems. A total conversion should be able to select a new world, map, date, catalogs, systems and UI. A historical Earth scenario and a small fictional world are separate proofs of that goal. See [Data](data.md), [Lifecycle hooks](lifecycle.md) and [Scenarios and total conversions](total-conversions.md).

There is one player-facing install for the Geo ModForge runtime. A compatible Workshop mod is a compiled package that appears in the game's **Manage Mods** screen and participates in the same activation and dependency decisions as other mods. Author tools run on the author's machine. Keep the game's navigation, rendering shell and simulation process in place. Insert a renderer bridge and a simulation adapter at verified integration points and prefer native extension points when they cover the required behavior.

## Composition and performance

Treat compatibility as an interface. Give each mod an identity, load dependencies before consumers, expose mod-owned capabilities and state through explicit contracts, and diagnose competing replacement claims. Distinct contributions should compose without a global injection order deciding gameplay or UI by accident. See [Mod dependencies and submods](mod-dependencies.md) and [Game UI](game-ui.md).

Lazy-mount UI as screens become active, reuse the game's worker views and updates, bound reactive work to changed data, and release subscriptions when consumers close. Solid is the chosen UI runtime because it combines JSX and fine-grained updates with direct DOM rendering. It runs on the game renderer thread and uses normal Chromium layout and painting. React and Preact would add their own rendering runtime, and Svelte would use a different authoring model. Browser benchmarks informed the discussion, while the acceptance test is frame time, startup and memory measured in the actual game. Set budgets from measured baselines before advertising performance.

The [prototype evidence](prototype-evidence.md) establishes a working starting point. The [implementation sequence](implementation-sequence.md) defines what must be verified for distribution and public compatibility.

## Package ownership

The accepted package map describes the planned structure. The existing mixed adapter is split as its callers migrate to the built roots. Add the C and E packages with their first consumers.

| Package · first gate | Layer and responsibility | May import |
| --- | --- | --- |
| contracts · A | Foundation, shared interchange and pure decoders | None |
| sdk · A | Author foundation, stable declarations and author outcomes | None |
| asar-source · A | Private Node adapter, bounded read-only ASAR access | None |
| bindings · A | Offline generator, reviewed per-build pack/report and later reference export | contracts, asar-source; content from E when emitting its format |
| runtime · A | In-game host, four isolated realm entries and two compiler artifacts | contracts; SDK types in renderer/worker; components in renderer from C; content in worker from E |
| release · A | Offline composer, keyed inputs to installable image | contracts |
| installer · A | Player operations, installed target, platform effects and durable lifecycle | contracts, asar-source |
| authoring · A | Author tool, project to native folder or paired UI generation | contracts, sdk; content from E |
| cli · A | Presentation, command routing and reporting | contracts, installer, authoring |
| components · C | Public renderer presentation library, shared Solid controls | None; host-linked Solid peer |
| content · E | Pure domain, catalog resolution and later world/scenario rules | contracts |

## Artifact handoffs

Bindings inspects a pinned pristine specimen offline and emits the keyed pack and capability report. Release alone assembles the release image for the supported build and verifies the pack, report and four matching runtime outputs. Installer consumes the assembled image through the platform seam. Runtime owns the versioned compiler linkage and canonical worker recipe. Authoring consumes these as files and emits the native mod folder or a complete paired UI generation. Repository tooling sequences builds and qualification.

[Engineering guide](../engineering.md) defines the layers and three checked graphs. [Engine and bridge](engine-bridge.md) owns realm responsibilities. [Implementation sequence](implementation-sequence.md) describes each gate.
