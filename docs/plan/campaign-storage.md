---

type: Plan
title: Campaign storage
description: Native save format, mod-owned state, migrations, player preferences and save compatibility.
status: draft
sources:

- id: native-storage
  resource: "Installed Geoplanetical 1.2.2, resources/mod-kit/modding.txt, Memory and script lifecycle sections, simulation snapshot and save writer."
- id: save-reader
  resource: "arx-geomods src/arx_geomods/read_save.py and a locally inspected GEOSAV v3 file."

---

# Campaign storage

The simulation worker owns the live campaign. The renderer has a session client and a cache of views. Solid props, signals and context carry projections or local UI state. A UI command changes campaign values by reaching the worker. See the [public API](public-api.md) for this boundary.

| Kind of state | Owner | Lifetime |
| --- | --- | --- |
| Local UI, such as a search field | Solid component | The mounted view. |
| Selected exchange or scratch layout | Renderer session | Can survive navigation and compatible hot reload. |
| Preferred layout or key binding | Per-player Geo ModForge preferences | Across campaigns on that profile. |
| Completed focuses or a one-time news flag | Owner mod in the worker | Saved with the campaign. |
| Solved day-zero economy | Checkpoint cache | Reused for matching scenario inputs. See [Data](data.md#day-zero-economy-checkpoint). |

In the scratch test `layoutToggle` is a renderer-supplied element prop. The editable page decides where to place it. The renderer keeps a layout boolean and copies it across hot reload. A process restart defaults to native layout. This is session state.

## Key decisions

Use the native capture and restore path when the adapter can enroll Geo ModForge state safely. Add typed defaults, JSON validation, a state schema version, and explicit migration functions. Validate on the worker at the owning mod's serialization boundary. Keep saved data compact and store stable IDs and authored values. Recompute caches and derived values as needed. Commit gameplay effects and their saved completion records consistently in the native worker.

## Details

Browse the [detail index](campaign-storage/index.md).

- [Native save path](campaign-storage/native-save-path.md) describes the GEOSAV container and native mod state lifecycle.
- [Proposed Geo ModForge storage contract](campaign-storage/storage-contract.md) covers inter-mod access, compatibility, and persistence tests.
- [Ownership at the first engine boundary](campaign-storage/engine-boundary.md) describes worker enrollment, staged migrations, and save recovery verification.
