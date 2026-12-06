---

type: Plan
title: Systems
description: System selection, compatibility, UI bindings and saved state.
status: draft
sources:

- resource: "Git b528828:docs/plan/total-conversions.md, replaceable systems and bindings."
- id: installed-world
  resource: "Geoplanetical 1.2.2 installation archive, renderer/runtime-data, renderer/textures, globe initialization and native worker calendar."

---

# Systems

Model a system by the catalogs and services it consumes, the queries and actions it exposes, the [lifecycle phases](../lifecycle.md) where it runs and the state it owns and saves. A conversion can choose a built-in system, configure one with a new catalog, disable one with a documented fallback, or select a replacement with a compatible or explicitly different capability. A technology catalog with new names can still use native research mechanics. A technology model with a different progression algorithm needs a replacement worker system and a matching UI contract.

Start by identifying these boundaries for politics and laws, demographics, economy and finance, research, military and transport. Some game constants, registries, event scripts and UI screens may assume today's Earth, ISO codes, modern currencies, date anchors or particular mandatory systems. Audit each assumption against a deliberately small fixture using unfamiliar IDs and a different date. Remove or adapt the assumptions at verified seams as they become blockers. Useful native execution seams and targeted replacements belong to the [engine and bridge](../engine-bridge.md) and [public API](../public-api.md).

When the scenario chooses a replacement system, validate downstream dependencies and bind the matching views and commands. For example, a world without the native equity market should surface Stock Market as unavailable or supply its own market UI and compatible capability. A submod can depend on that market capability or restrict itself to the conversion's world ID. Record the world, scenario and system versions with saved campaigns and checkpoints. Reopening the campaign must select a compatible provider set before restoring worker state. See [Campaign storage](../campaign-storage.md).
