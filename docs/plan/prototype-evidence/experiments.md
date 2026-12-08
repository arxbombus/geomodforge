---

type: Reference
title: Prototype experiments
description: Observed prototype results, experiment limits and startup timing.
status: stable
sources:

- id: scratch
  resource: "Local ignored playground checkout, its README, dev and debug scripts, installed CLI, game patch, SDK and demo template."
- id: game
  resource: "Installed Windows Geoplanetical 1.2.2, Steam build 27160664, companion code-mod guide and isolated test runs."

---

# Prototype experiments

| Experiment | Observed result |
| --- | --- |
| Isolated launcher | A Solid counter could open via **Ctrl+Shift+L** in a running game and take live UI changes. The first launcher used a temporary game/profile and a debugger connection. It established UI feasibility. |
| Installed scratch bridge | The one-time patch let the game load compiled renderer and simulation code on normal launch. The author-side CLI built and published files without running a second simulation. The patch was restored and reapplied against the same build. |
| Treasury API and scenario | A TSX page imported a local scratch SDK, read the actual ledger, added and subtracted credits and set a target balance in billions. The simulation worker called the native ledger operations. The test also showed Switzerland starting at 10,000 bn and native news firing on crossing 20,000 bn. |
| Project watch | The installed dev command could watch the canonical template in place or point at a separate scaffolded project. Rendering changed after a source save while the game stayed open. CSS was built with Tailwind and scoped in the renderer. |
| Native Stock Market widget | The live Treasury badge mounted beside the native market picker. The widget was present once per active layout and disposed on leaving the page. |
| Replacement Stock Market | The same game tab switched between the prototype's replacement layout and the native layout. The Solid replacement displayed native market rows and a company filter. In the isolated test all 52 rendered US listing IDs matched the worker response. The selected exchange survived a layout toggle and hot reload. The replacement demonstrates reading and composition. Trading stays available through the native layout. |
| Keyboard | Typing `12` worked inside the replacement search and the treasury number input. The first-run guide blocked the outside-field shortcut during the isolated campaign. A focused check using the installed shortcut handler verified that non-editing paths still dispatch speed 1 and 2. |
| Development logs and tools | The prototype's installed loader forwarded renderer logs and errors to the CLI dev command through a Windows named pipe. Worker output uses the game's diagnostic log. The Windows shortcut and native console command opened DevTools. Renderer log forwarding and default docking invocation were separately exercised through a loader integration fixture. |
| Save format and mod storage | A real GEOSAV v3 directory and `core.sat.mods` were inspected. The native worker and official guide establish private `geo.state` capture and restore. A Geo ModForge-owned state round-trip is a future integration test. |
| Binding discovery | A read-only selector probe recovered treasury credit and debit roles after synthetic declaration renames and rejected a missing marker. This was on the same underlying build. |

## Startup timing

One scratch startup took about four minutes and forty seconds after deliberately forcing the native day-zero recalculation. The slow part was new-campaign certification near step **12/13**. It was separate from UI bundling, the 100 ms watcher debounce and the additional 75 ms renderer publication delay. The data plan proposes a different [checkpoint cache policy](../data.md#day-zero-economy-checkpoint).
