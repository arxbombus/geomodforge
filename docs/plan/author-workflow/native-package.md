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
| mod.json | Strict native format with id, version, name, contentApi 3, tier code, requires as ID list, script worker.js, locales.en locales/en.json, data["modkit-package"] modkit/package.json. A UI-only executable mod gets an inert native worker entry to participate in the code-consent flow. Inspect data-only extensions separately before claiming a lower consent tier. |
| modkit/package.json | Framework descriptor in the native JSON data slot. Proposed fields include schemaVersion, runtimeRange, required bindings, required mod ranges/capabilities, provided capabilities, state schema and a role/path/size/SHA-256 inventory for compiled entries and optional content. The descriptor references a finite, validated set of files. The descriptor is hashed externally as part of the package image. Native ID/version/required IDs are authoritative; reject contradictions. |
| worker.js, modkit/ui.js, modkit/styles.css, locales/en.json | Worker classic format-3 script, renderer registration factory, scoped CSS and native text table. Source TS and author tooling stay in the author project. Use role-specific budgets, UTF-8 validation, package-contained unique paths, symlink/reparse-point containment and digest checks at build and load. Bind each revision to the bytes actually inspected. Defer splitting or external dynamic imports until supported by the loader. |

One inventory function in the adapter drives native scan augmentation and future publish staging. The normal format-3 scanner covers the script, locale and descriptor. Extend it to validate referenced JS/CSS/assets, retain only renderer bytes in main's renderer plan and remove the reserved descriptor from worker-visible data. The publisher in 27160664 stageContent calls modManifestFiles and strips image metadata. modCodeFiles is a separate enumeration; a manifest-valid pack does not establish that its code ships. Extend staging to handle native code files and the descriptor inventory with their exact binary bytes and bounded paths while preserving native image processing where appropriate. If content hashes cover a transformed image, hash its final canonical staged form or track authored and distributed digests separately. First prove staged-file equality locally, then perform an authorized Workshop round-trip at the distribution gate.
