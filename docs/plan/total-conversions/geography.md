---

type: Plan
title: Geography and the globe
description: Map providers, spatial identity and shared renderer and worker data.
status: draft
sources:

- id: installed-world
  resource: "Geoplanetical 1.2.2 installation archive, renderer/runtime-data, renderer/textures, globe initialization and native worker calendar."

---

# Geography and the globe

The installed game already separates province geometry, globe textures, cities and route data. Use the [Map data plan](../map-data.md) for the verified asset formats and authoring workflow. A supported conversion interface still needs bindings across the renderer and worker as they share location identities and spatial assumptions. The worker also contains hard-coded date values that need tracing before the engine can promise arbitrary start dates.

| Layer | Scenario supplies | Engine must do |
| --- | --- | --- |
| Surface and projection | Globe textures, terrain, display projection, atmosphere and labels. | Feed authored assets to a supported renderer provider. Keep a replacement renderer provider possible for a world or projection that the adapted game globe cannot represent. |
| Spatial identity | Province geometry, water and land boundaries, region IDs, location coordinates and starting owners. | Build picking and overlay indexes from the same IDs the simulation uses. Resolve selections and camera focus to real campaign entities. |
| Simulation geography | Adjacency, paths, cities, capitals, ports, transport networks, climate inputs and resource locations. | Build route, market and population indexes from the selected geography. Validate cross-references, units and topology before initialization. |
| Catalogs and starting state | Countries, characters, factions, laws, technology trees, unit definitions, currencies, goods, budgets and initial statistics. | Resolve catalog ownership, validate required inputs and seed a coherent world for the chosen systems. |
| Calendar and history | Start date, calendar if supported, scenario presets and compatible historical datasets. | Route clock-dependent initialization, scheduled events, UI dates, data lookup and save metadata through the selected world rules. |

Reuse the game's globe pipeline first through a provider that accepts different source geometry and assets. A replacement texture can prove the asset binding, and a separate geometry test must prove real province selection. Eventually support replacing the map provider itself if our alternate projections warrant it. A map provider needs to render the resolved world, return stable IDs from picking, focus a selected location, draw game-visible layers and clean up when the world closes. The Geo ModForge engine owns navigation and passes decoded spatial data and stable IDs across the renderer/worker boundary. Both sides load the same resolved world descriptor. That lets transport routes, orders and HUD selections refer to the provinces everyone sees.
