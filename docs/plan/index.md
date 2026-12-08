# Geo ModForge design plan

Build a TypeScript-first framework that lets authors extend the existing Geoplanetical game, compose Solid UI, replace data and add gameplay behavior. Total conversions are a long-term design goal, with replaceable worlds and systems. Players install the Geo ModForge runtime once and manage compatible mods through the game's **Manage Mods** screen. Authors use normal TypeScript projects, and mods can depend on and extend one another.

The accepted package structure and gate sequence govern implementation. The current target is game 1.2.2 (Steam build 27160664) on macOS Apple Silicon. Domain proposals and prototype results provide context for later gate design.

## Plan parts

- [Scope and architecture](architecture.md) - Product goals, runtime boundaries, package responsibilities and release assumptions.
- [Engine and bridge](engine-bridge.md) - Bootstrap, package activation, the game integration bindings and the boundary between the SDK and native execution.
- [Bindings and generator](bindings-generator.md) - Offline build mapping, capability reporting and release handoffs.
- [Author workflow](author-workflow.md) - Project shape, build outputs, tooling, hot reload, debugging and author-facing conventions.
- [Author workflow details](author-workflow/index.md) - Project and build instructions, development workflow, treasury example and native packaging.
- [Geo ModForge CLI](cli.md) - Built author and player command routing, ownership and gate placement.
- [Public API and simulation](public-api.md) - Typed views, commands, events, worker hooks and future rule replacement.
- [Lifecycle hooks](lifecycle.md) - Native code-mod hooks, typed author entry points and proposed scheduling, ownership and ordering.
- [Game UI](game-ui.md) - Named slots, editable layouts, full page replacement and renderer lifecycle.
- [Routing](routing.md) - Config-based routes, typed navigation within and between mods, and adapter-backed links into native screens.
- [Components package](components.md) - Shared Solid components, game styling, primitives, focus and accessibility.
- [Campaign storage](campaign-storage.md) - Native save format, mod-owned state, migrations, player preferences and save compatibility.
- [Data](data.md) - Editable vanilla reference data, folder-based JSON catalogs, full replacements and scenario checkpoint reuse.
- [Map data](map-data.md) - Editable geography and source assets, native map formats and generated spatial data.
- [Scenarios and total conversions](total-conversions.md) - Replaceable worlds, geography, game catalogs and simulation systems for historical and fictional scenarios.
- [Mod dependencies and submods](mod-dependencies.md) - Native mod-manager integration, versioned provider contracts and a focus-tree submod example.
- [Shared JavaScript dependencies](shared-libraries.md) - Tree shaking, shared runtime libraries, Workshop providers and exact-copy fallbacks.
- [Runtime and compatibility](runtime-compatibility.md) - One-time installation, platform targets, game-update adapters and generated bindings.
- [Prototype evidence](prototype-evidence.md) - What the treasury and Stock Market experiments demonstrated and their limits.
- [Implementation sequence](implementation-sequence.md) - Gates A–G, their prerequisites and acceptance evidence, and the twelve Gate A seeds.

For the implementation handoff, use [Agent roles](../agent-roles.md). For naming and repository tooling, use [Project conventions](../project-conventions.md). Return to the [documentation index](../index.md) for OKF navigation.
