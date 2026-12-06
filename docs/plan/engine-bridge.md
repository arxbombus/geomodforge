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

| Layer | Entry and work |
| --- | --- |
| Installer | Select an adapter for the verified executable, archive and worker. Install the minimum bootstrap hooks and record matching recovery information. Runs only for install, repair or upgrade. |
| Electron main | Start the installed engine alongside normal game startup. Read compiled packages already discovered by the game, use the native manager's enabled state and coordinate local file I/O and dev diagnostics. |
| Preload and renderer adapter | Expose the small bridge needed by the renderer, attach to native navigation and screen lifecycle, and hand mounts and typed session clients to the renderer engine. |
| Simulation adapter | Attach at native worker bootstrap and registration seams. Execute scenario loading, gameplay rules, queries, commands and save adapters in the game's worker session. |
| ModKit SDK | Marshal supported calls and expose typed data and registration shapes. Mod code imports these stable contracts. |

The installed bootstrap is shared. On each game launch the runtime reads the enabled packages and registers their compiled entries with the appropriate context. The adapter wires known native worker entry points at installation or repair. Use the existing simulation host request mechanism when it provides the needed contract. The experimental loader crossed from Electron main to the renderer to evaluate a compiled UI artifact, and the patched native worker loaded a separate compiled simulation entry. The production bridge needs the same context boundaries with a versioned package protocol and reliable activation and teardown. See [Prototype evidence](prototype-evidence.md).

## Details

Browse the [detail index](engine-bridge/index.md).

- [Binding families](engine-bridge/bindings.md) covers native integration points, public effects and adapter validation requirements.
- [Activation and session consistency](engine-bridge/activation.md) covers package validation, command and session lifetimes, failure handling and development publication.
- [First engine verification](engine-bridge/verification.md) covers end-to-end checks and the native integration points verified on build 1.2.2/27160664.
- [Normal page delivery and provisional setup](engine-bridge/page-delivery.md) covers resource delivery, shared runtime imports and setup qualification.
