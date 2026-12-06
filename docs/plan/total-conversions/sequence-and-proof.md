---

type: Plan
title: Sequence and proof
description: Validation steps from a historical scenario to a custom world and replacement systems.
status: draft
sources:

- id: installed-world
  resource: "Geoplanetical 1.2.2 installation archive, renderer/runtime-data, renderer/textures, globe initialization and native worker calendar."

---

# Sequence and proof

1. On the existing globe, replace a bounded subset of a historical scenario's catalogs and territory ownership. Prove removals by omitting an excluded country from the final data, setup picker, worker queries and map selection. Advance days, save and reopen.
2. Boot a small original world with a few provinces and countries, a custom map and stable non-vanilla IDs. Verify that rendered geometry, picking, adjacency and movement refer to the same locations. Use a different start date, exercise transport and cross a month boundary. Keep this fixture small enough to isolate hidden game assumptions.
3. Change a catalog and one independent system in that world. Verify its worker commands, effects, screens and persistence while unrelated native systems still operate. Test conflicting conversions, unavailable vanilla routes, stale checkpoints and mods that explicitly support a different world.
4. Expand the verified contracts toward historical and fantasy conversions. Use the tiny-world evidence to prioritize renderer bindings, catalog replacement and deeper worker adapters. Larger content packs follow each supported combination of world, systems and saves.

A full conversion succeeds when the renderer, simulation, author SDK, game manager and save system agree on the same scenario. The 1.2.2 scratch experiments establish extension and replacement seams for limited UI and treasury behavior. The custom-world and system-replacement experiments above are required to establish the broader claim.
