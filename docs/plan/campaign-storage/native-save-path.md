---

type: Plan
title: Native save path
description: The GEOSAV container and native mod state lifecycle.
status: draft
sources:

- id: native-storage
  resource: "Installed Geoplanetical 1.2.2, resources/mod-kit/modding.txt, Memory and script lifecycle sections, simulation snapshot and save writer."
- id: save-reader
  resource: "arx-geomods src/arx_geomods/read_save.py and a locally inspected GEOSAV v3 file."

---

# Native save path

In the inspected build a `.gsav` is a GEOSAV v3 binary container with metadata, a part directory and checksums. Real inspected sections include `core`, `countries`, `finance`, `transport`, `construction`, `cgetrade`, `people` and `statistics`. Much of the content is compressed JSON and statistics can include packed arrays. The worker settles pending day work and captures the state. Electron writes the completed artifact through a temporary file and commits it by rename.

The shipped native `geo.state` is private to one mod ID and saved under `sat.mods` inside `core`. It accepts a plain JSON-compatible object. The worker restores it, initializes on first activation and invokes the native migration lifecycle when a saved mod version differs. The inspected game retains a disabled mod's state. The official elite-pressure example stores anger by country key there. Ordinary module variables are scoped to the running script. The scratch worker loads an independent module. Enrolling compiled Geo ModForge entries in native persistence is an implementation task.
