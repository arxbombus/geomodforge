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

A proposed scenario file in `data/scenarios/early-reign.json` could look like this. The system references identify providers. The corresponding worker entries supply any custom behavior.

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

## Details

Browse the [detail index](total-conversions/index.md).

- [Geography and the globe](total-conversions/geography.md) - Map providers, spatial identity and shared renderer and worker data.
- [Systems](total-conversions/systems.md) - System selection, compatibility, UI bindings and saved state.
- [Sequence and proof](total-conversions/sequence-and-proof.md) - Validation steps from a historical scenario to a custom world and replacement systems.
