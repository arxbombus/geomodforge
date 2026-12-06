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

| Kind of state                             | Owner                         | Lifetime                                                                              |
| ----------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------- |
| Local UI, such as a search field          | Solid component               | The mounted view.                                                                     |
| Selected exchange or scratch layout       | Renderer session              | Can survive navigation and compatible hot reload.                                     |
| Preferred layout or key binding           | Per-player ModKit preferences | Across campaigns on that profile.                                                     |
| Completed focuses or a one-time news flag | Owner mod in the worker       | Saved with the campaign.                                                              |
| Solved day-zero economy                   | Checkpoint cache              | Reused for matching scenario inputs. See [Data](data.md#day-zero-economy-checkpoint). |

In the scratch test `layoutToggle` is a renderer-supplied element prop. The editable page decides where to place it. The renderer keeps a layout boolean and copies it across hot reload. A process restart defaults to native layout. This is session state.

## Native save path

In the inspected build a `.gsav` is a GEOSAV v3 binary container with metadata, a part directory and checksums. Real inspected sections include `core`, `countries`, `finance`, `transport`, `construction`, `cgetrade`, `people` and `statistics`. Much of the content is compressed JSON and statistics can include packed arrays. The worker settles pending day work and captures the state. Electron writes the completed artifact through a temporary file and commits it by rename.

The shipped native `geo.state` is private to one mod ID and saved under `sat.mods` inside `core`. It accepts a plain JSON-compatible object. The worker restores it, initializes on first activation and invokes the native migration lifecycle when a saved mod version differs. The inspected game retains a disabled mod's state. The official elite-pressure example stores anger by country key there. Ordinary module variables are scoped to the running script. The scratch worker loads an independent module. Enrolling compiled ModKit entries in native persistence is an implementation task.

## Proposed ModKit storage contract

Use the native capture and restore path when the adapter can enroll ModKit state safely. Add typed defaults, JSON validation, a state schema version, and explicit migration functions. Validate on the worker at the owning mod's serialization boundary. Keep saved data compact and store stable IDs and authored values. Recompute caches and derived values as needed. Commit gameplay effects and their saved completion records consistently in the native worker.

An owner mod publishes any inter-mod read or action through a versioned capability. Consumers get a snapshot of agreed fields or request a worker command, and the owner governs writes. A declared dependency orders loading and gives the consumer access to the published contract. The native runtime indexes mod state by ID and exposes the current mod's entry through its getter. ModKit should keep that ownership model. The native host command dispatcher can be a route for intentionally published commands where it fits. See [Mod dependencies and submods](mod-dependencies.md).

Preserve the last valid state if a migration fails and attribute the failure to the provider and version. Disable dependent behavior that would write inconsistent state and preserve prior bytes through save or recovery. Retain inactive mod state and stable IDs when possible. If a campaign depends on missing or incompatible gameplay code, expose the reason before unsafe activation and require the player to resolve it. Historical progress should remain readable after the provider returns. A mod that only supplies UI can have a lighter compatibility policy than a mod whose rules determine durable progress.

Record the world ID, scenario ID and relevant provider versions in the campaign compatibility metadata. Resolve those dependencies before restoring worker state or migrating IDs. Loading a different world starts its own campaign unless a migration explicitly understands both worlds. See [Scenarios and total conversions](total-conversions.md).

Test two separate saves, a load of the same save, disable and re-enable, migration success and failure, and recovery from a rejected write. For the first persistent treasury example, store a one-time milestone flag in the worker and verify that load and later threshold crossings respect it. The existing scratch threshold fires on each eligible crossing.
