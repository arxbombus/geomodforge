---

type: Plan
title: Scenarios and total conversions
description: Replaceable worlds, geography, game catalogs and simulation systems for historical and fictional scenarios.
status: draft
sources:

- id: installed-world
  resource: "Geoplanetical 1.2.2 installation archive, renderer/runtime-data, renderer/textures, globe initialization and native worker calendar."

---

# Scenarios and total conversions

Make total conversion an architectural goal. A scenario selects a world, start rules, content catalogs, active systems and compatible UI. A historical 1939 scenario can reuse Earth's geography and the core economy where they fit, while replacing the roster of countries, territorial assignments, starting economy, currency definitions, laws, technologies, units, assets and calendar inputs. A Game of Thrones-style fantasy scenario needs its own geography and political map as well as those catalogs. The game can reuse its render and simulation infrastructure wherever the contracts make sense.

One scenario owns a campaign. It can select existing providers, choose replacement providers for individual systems and allow compatible mods to extend the result. Two competing conversion packages need an explicit scenario selection. A submod can depend on a named conversion and the relevant system capabilities, using the game's existing mod manager. Select those dependencies before building the world. See [Data](data.md) and [Mod dependencies and submods](mod-dependencies.md).

A proposed scenario file in `data/scenarios/earlyReign.json` could look like this. The system references identify providers. The corresponding worker entries supply any custom behavior.

```json
{
  "id": "seven-realms/early-reign",
  "world": "seven-realms",
  "startDate": "0104-01-01",
  "catalogs": "seven-realms",
  "systems": {
    "economy": "base/economy",
    "laws": "seven-realms/feudalLaws",
    "stockMarket": "disabled"
  }
}
```

The world reference chooses the map provider and authored geography. The catalog reference can select complete replacements for families such as countries and technologies. The system map can retain a compatible economy, select custom politics and explicitly disable an unavailable stock market. The new-campaign picker exposes the scenario after the manager resolves its dependencies.

## Geography and the globe

The installed game already separates province geometry, globe textures, cities and route data. Use the [Map data plan](map-data.md) for the verified asset formats and authoring workflow. A supported conversion interface still needs bindings across the renderer and worker as they share location identities and spatial assumptions. The worker also contains hard-coded date values that need tracing before the engine can promise arbitrary start dates.

| Layer                       | Scenario supplies                                                                                                             | Engine must do                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surface and projection      | Globe textures, terrain, display projection, atmosphere and labels.                                                           | Feed authored assets to a supported renderer provider. Keep a replacement renderer provider possible for a world or projection that the adapted game globe cannot represent. |
| Spatial identity            | Province geometry, water and land boundaries, region IDs, location coordinates and starting owners.                           | Build picking and overlay indexes from the same IDs the simulation uses. Resolve selections and camera focus to real campaign entities.                                      |
| Simulation geography        | Adjacency, paths, cities, capitals, ports, transport networks, climate inputs and resource locations.                         | Build route, market and population indexes from the selected geography. Validate cross-references, units and topology before initialization.                                 |
| Catalogs and starting state | Countries, characters, factions, laws, technology trees, unit definitions, currencies, goods, budgets and initial statistics. | Resolve catalog ownership, validate required inputs and seed a coherent world for the chosen systems.                                                                        |
| Calendar and history        | Start date, calendar if supported, scenario presets and compatible historical datasets.                                       | Route clock-dependent initialization, scheduled events, UI dates, data lookup and save metadata through the selected world rules.                                            |

Reuse the game's globe pipeline first through a provider that accepts different source geometry and assets. A replacement texture can prove the asset binding, and a separate geometry test must prove real province selection. Eventually support replacing the map provider itself if our alternate projections warrant it. A map provider needs to render the resolved world, return stable IDs from picking, focus a selected location, draw game-visible layers and clean up when the world closes. The ModKit engine owns navigation and passes decoded spatial data and stable IDs across the renderer/worker boundary. Both sides load the same resolved world descriptor. That lets transport routes, orders and HUD selections refer to the provinces everyone sees.

## Systems

Model a system by the catalogs and services it consumes, the queries and actions it exposes, the [lifecycle phases](lifecycle.md) where it runs and the state it owns and saves. A conversion can choose a built-in system, configure one with a new catalog, disable one with a documented fallback, or select a replacement with a compatible or explicitly different capability. A technology catalog with new names can still use native research mechanics. A technology model with a different progression algorithm needs a replacement worker system and a matching UI contract.

Start by identifying these boundaries for politics and laws, demographics, economy and finance, research, military and transport. Some game constants, registries, event scripts and UI screens may assume today's Earth, ISO codes, modern currencies, date anchors or particular mandatory systems. Audit each assumption against a deliberately small fixture using unfamiliar IDs and a different date. Remove or adapt the assumptions at verified seams as they become blockers. Useful native execution seams and targeted replacements belong to the [engine and bridge](engine-bridge.md) and [public API](public-api.md).

When the scenario chooses a replacement system, validate downstream dependencies and bind the matching views and commands. For example, a world without the native equity market should surface Stock Market as unavailable or supply its own market UI and compatible capability. A submod can depend on that market capability or restrict itself to the conversion's world ID. Record the world, scenario and system versions with saved campaigns and checkpoints. Reopening the campaign must select a compatible provider set before restoring worker state. See [Campaign storage](campaign-storage.md).

## Sequence and proof

1. On the existing globe, replace a bounded subset of a historical scenario's catalogs and territory ownership. Prove removals by omitting an excluded country from the final data, setup picker, worker queries and map selection. Advance days, save and reopen.
2. Boot a small original world with a few provinces and countries, a custom map and stable non-vanilla IDs. Verify that rendered geometry, picking, adjacency and movement refer to the same locations. Use a different start date, exercise transport and cross a month boundary. Keep this fixture small enough to isolate hidden game assumptions.
3. Change a catalog and one independent system in that world. Verify its worker commands, effects, screens and persistence while unrelated native systems still operate. Test conflicting conversions, unavailable vanilla routes, stale checkpoints and mods that explicitly support a different world.
4. Expand the verified contracts toward historical and fantasy conversions. Use the tiny-world evidence to prioritize renderer bindings, catalog replacement and deeper worker adapters. Larger content packs follow each supported combination of world, systems and saves.

A full conversion succeeds when the renderer, simulation, author SDK, game manager and save system agree on the same scenario. The 1.2.2 scratch experiments establish extension and replacement seams for limited UI and treasury behavior. The custom-world and system-replacement experiments above are required to establish the broader claim.
