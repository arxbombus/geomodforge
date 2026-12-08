---

type: Plan
title: Native package
description: The distributable folder, file inventory and Workshop staging.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/author-workflow.md, candidate B against baseline 7348fc4."

---

# Native package

## One distributable native folder

| Output | Consumer and inspection rule |
| --- | --- |
| mod.json | The native manifest owns identity and version and declares the script, locale and reserved descriptor. |
| geomodforge/package.json | The reserved descriptor declares renderer roles, capabilities, format and version ranges. Main uses it for admission. |
| worker.js, geomodforge/ui.js, geomodforge/styles.css, locales/en.json | Authoring emits the runtime-owned worker recipe, compiled page and optional style. Main checks the recipe for the worker grant and pins inspected renderer roles. |

Gate F assigns compiled inventory preparation to authoring and native publisher handoff to runtime main. The publisher in 27160664 stageContent calls modManifestFiles and strips image metadata. modCodeFiles is a separate enumeration; a manifest-valid pack does not establish that its code ships. Extend staging to handle native code files and the descriptor inventory with their exact binary bytes and bounded paths while preserving native image processing where appropriate. If content hashes cover a transformed image, hash its final canonical staged form or track authored and distributed digests separately. First prove staged-file equality locally, then perform an authorized Workshop round-trip at the distribution gate.

The runtime serves admitted renderer roles from `geomodforge://ui/`. Its scheme is registered alongside the game’s native `geomod:` mod asset scheme.
