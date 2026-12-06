---

type: Plan
title: Runtime responsibilities
description: Responsibilities, inputs and outputs for the runtime, SDK and author tooling.
status: draft
sources:

- resource: "Git b528828:docs/plan/architecture.md, runtime responsibilities and package boundaries."
- resource: ".agent-workspace/arena/astra-6.2-high/architecture.md, candidate B against baseline 7348fc4."

---

# Runtime responsibilities

| Deliverable | Owns and consumes | Produces; downstream dependence |
| --- | --- | --- |
| Build adapter and compatibility profile | Privately owned exact native source bindings, matched platform/build hashes, patch and reverse plan, required/optional capability tests, embedded runtime targets. | Machine-readable binding and UI-target catalogs, adapter entry points per realm and verified release manifest. Installer, renderer/worker integration, reference export and optional generator target this contract. |
| Installer and restore executable | Standalone player process. Discovers the game or accepts an explicit root; handles exact compatibility, backups, interruption, upgrade, rollback. Runs as repo scripts until Gate E packages it as a self-contained executable. | One installed runtime generation and receipt. Does not compile authors' projects. |
| Package format and resolver | Shared, realm-neutral validation of descriptor, identity/version, role, content inventory, exact digests, provider ranges, replacement claims and deterministic ordering. | Frozen activation plan with per-owner diagnostics and capability grants. Native order/rules and the game's manager own enablement and consent. CLI preflight and main both validate with the same specification. |
| Electron main + preload integration | Uses native discovery and settings, inspects actual bytes, constructs the launch plan; preload exposes only the approved game-frame operations. Main owns per-user paths, cached bytes, diagnostics and development attachment. | Immutable package generation for the game renderer and native worker bootstrap, bound to the same activation ID. Failure can disable a package and its required dependents. |
| Simulation adapter and worker runtime | Runs exclusively inside the game's authoritative worker. Owns ledgers, native handlers/phases, campaign identity, commands, provider registry and typed state migrations. | Bounded immutable results or named errors, facts and committed view updates. Saves are captured by the native worker. Provider state is keyed by stable mod ID. |
| Renderer adapter and runtime | Owns route selection, slot/replacement registry, page removal/native fallback, mounts, reactive projections, focus, scoped CSS, cleanup and local UI reload. | Typed session client, owner-scoped mount context and diagnostics. Publish editable layouts and target IDs with each build capability catalog. |
| SDK and components | SDK has types and thin realm-specific adaptors for UI, simulation, data and provider contracts; no private game symbols. Components are named Solid 2 primitives and game-styled controls using the host's compatible Solid context and theme. | Author imports, declaration packages and sample projects. Entries must work through compiled package exports, including the components package's production import path. |
| [geomodkit CLI and author compiler](../cli.md) | Node-only Gunshi dispatch and Ansis diagnostics for scaffold, check, build and dev. Share the TypeScript, Solid, CSS and inventory pipeline across build and watch. | Editable author project, compiled native folder and last-good local revision. The standalone installer owns runtime status and writes. |
| Data compiler and scenario initialization | Versioned editable vanilla references, record schemas, folder discovery, provenance, stable ID validation, patch/remove/full replacement; resolves world, catalogs, rules, calendar, seed and settings before native initialization. | Resolved input graph and certified cache key. Worker solves on miss, reports progress, validates cache and commits it atomically. Renderer and worker consume the same effective IDs. |
| Map and conversion providers | Compile or explicitly supply geometry, ownership, picking, adjacency, movement and transport indexes/textures. Scenario owns provider selection, compatible calendar, systems and UI availability. | Versioned world/system capabilities with declared conflicts, sharing identical IDs between drawing, movement, saves and cache. Saves pin the selected world. |
| Publisher, shared dependency tooling and compatibility lab | Native Workshop stages exactly verified bytes; authors declare mod prerequisites and separately declare npm deps. Bundle/tree-shake small private deps. Profile shared heavy libraries by exact version, format, hash and realm; isolate incompatible versions/fallbacks. | Downloadable packages, notice inventory and measured library policy. Hand-authored adapters precede generator experiments; second real build and macOS validation produce platform-specific release profiles. |

The SDK and components have distinct public package responsibilities. The SDK publishes typed, realm-specific author contracts, and the components package publishes reusable Solid primitives and game-styled controls. The installer, runtime adapter and CLI can remain internal packages or executable targets. Keep authoring tools dependent on the published contracts in one direction and preserve separate renderer and simulation runtime boundaries. Document public package choices before publishing names and exports. See [Engine and bridge](../engine-bridge.md) for concrete entry and lifecycle paths.
