---

type: Plan
title: Data
description: Editable vanilla reference data, folder-based JSON catalogs, full replacements and scenario checkpoint reuse.
status: draft
sources:

- id: native-checkpoint
  resource: "Geoplanetical 1.2.2 day-zero economy assets, ModKit scratch worker adapter and arx-geomods economic_checkpoint.py."

---

# Data

Data includes scenario definitions and game catalogs used throughout a campaign. Examples include countries, laws, technologies, unit types, currencies, goods, industries and scenario-specific initialization values. The goal is a **complete, editable reference dataset for each supported vanilla build**, like the data folders Paradox modders can browse and copy. Expose the same authoring layout for data stored as loose files, packed assets or game-code definitions that an adapter can extract. The actual exported coverage grows as each catalog is verified. Simulation state and system behavior have their own [storage](campaign-storage.md) and [system owners](total-conversions.md).

## Edit records in place

Use JSON as the authored source. Browse the versioned vanilla reference tree, copy a record or write just the fields you want, and put it under the corresponding `data/` folder in the mod. The CLI discovers catalog records by folder and builds the game-ready data. Quote IDs as strings, including numeric-looking IDs that can have leading zeros. The stable `id` identifies the record and the filename can be descriptive.

```text
data/
  countries/
    switzerland.json
  technologies/
    industrial-tools.json
  scenarios/
    seven-realms.json
```

The data slice extends the treasury example with `data/countries/switzerland.json`. The engine slice uses the existing vanilla inputs and reaches the ledger after the campaign is ready.

```json
{
  "id": "756",
  "treasuryBn": 10000
}
```

Existing IDs inherit omitted fields. Merge nested objects by field and treat supplied arrays as whole-field replacements by default. A catalog can document a different rule for a specific field. New IDs get full-record validation. Keep one authored record per ID within a mod's catalog so duplicate edits are easy to spot.

Reserve `catalog.json` for optional controls in each catalog folder. Use `{ "remove": ["756"] }` to exclude just that base record. Use `{ "mode": "replace" }` and populate the folder with the full replacement records to take ownership of the entire catalog. Base records omitted by that replacement stay absent. Other compatible mods may explicitly extend the replacement after its owner. Ordinary edits use the default merge mode from the presence of the data files alone.

Publish the JSON schemas and reference records by game version. Editor validation and `geomodkit check` should name the file, record, field and conflicting provider. Generate TypeScript types from the same contracts so code can read the resolved data with types. Reserve a code-driven contribution API for cases that truly need generation or depend on runtime information. The standard content workflow stays folder-based and reviewable as JSON.

Resolve the active scenario and its providers first. Compose enabled compatible contributions in dependency order. Require an explicit owner for overlapping writes, delete-versus-edit collisions and competing full replacements. Then validate the assembled records across catalogs and against each active system's requirements. Report references to deleted records before a campaign starts. A local schema pass can validate fields, and the assembled check catches dependencies on data another mod removed.

Derive indexes and calibration from the final input. Keep player progress in campaign state, which has its own ownership and migrations. A different world or scenario starts a new campaign unless an explicit save migration has been designed. See [Map data](map-data.md) for geometry, assets and spatial datasets, and [Scenarios and total conversions](total-conversions.md) for system and world selection.

### First engine slice handoff

The first activation carries the native world and its scenario/initialization identity into both realms, with a separate ordered contribution inventory. Reserve an explicit pre-initialization resolution step for content and map providers. The first slice can represent the vanilla inputs through the adapter and diagnose unsupported authored catalogs. It must keep content inputs distinct from renderer artifacts, a saved campaign and its current balance. The original `LEt.boot` branches to `loadEconomicT0Checkpoint` for a new campaign and then calls `buildWorld`. The primary treasury example uses that native boot path. When data lands, compare the independent `treasury_opening_cash` path and the already measured scratch override with the validated input/cache flow below.

## Day-zero economy checkpoint

The game ships a precomputed opening economy checkpoint. With unchanged inputs, its native startup can validate and use that checkpoint. The scratch mod skipped the checkpoint when any opening treasury override was present, so the worker recalculated the economy and transport closure. In one observed test the boot took about four minutes and forty seconds, much of it noticed at **12/13**, where the game was certifying the opening economy. The bypass was a quick way to prove the altered seed. It added work to new campaign startup. See [Prototype evidence](prototype-evidence.md).

## Proposed cache flow

1. Resolve and validate the effective data and startup rules used by the chosen scenario's day-zero calculation. Keep the vanilla checkpoint path available when relevant inputs match the native scenario.
2. Look in a per-user ModKit cache for a certified checkpoint. Match the game build, checkpoint format, world and scenario identity, start settings and seed where relevant, effective inputs and participating worker initialization logic. Include the geographic indexes and mod order wherever they affect the result. Take the fingerprint after resolving inputs.
3. On a miss, run the native worker's normal opening calculation and show its real phases, elapsed time and a message such as **Rebuilding starting economy**. Publish a cache entry atomically only after successful day-zero certification. Concurrent launches for the same key should share the result or serialize generation.
4. On a hit, validate the stored artifact through the game adapter and load it. Treat invalid, incomplete or unmatched entries as misses. Store cache artifacts outside the game installation and preserve the active user's saves. A cache can be rebuilt from its inputs.

Reuse a checkpoint after a Tailwind, layout or widget edit. Changing treasury at campaign start, geographic data, a relevant game build or a participating startup rule should change the key. Start with deterministic declarative initialization. A hook with untracked file inputs, time or randomness requires explicit input tracking or a non-cacheable path. Keep one-off campaign side effects separate from the cacheable solved snapshot.

The existing Aurelia tooling already captures a native checkpoint and derives a fingerprint from its input assets. Reuse that evidence while validating the different lifecycle of a per-user runtime cache. A first slice passes when the correct treasury appears after a miss, an identical second launch uses the cache, a relevant data edit invalidates it and a UI-only edit reuses it. Compare resumed game state as well as elapsed time.
