---

type: Plan
title: Mod-owned gameplay
description: Worker lifecycle behavior, gameplay capabilities, rule terms and targeted replacement.
status: draft
sources:

- resource: "Git b528828:docs/plan/public-api.md, mod-owned gameplay and future rule replacement."
- id: game-api
  resource: "Installed Geoplanetical 1.2.2, renderer and simulation-worker bundles, public code mod guide and example SDK."

---

# Mod-owned gameplay

Use typed lifecycle exports for normal worker behavior. Publish mod-owned views, commands, effects and capabilities through explicit setup declarations where they need identity and validation. A law feature can provide JSON definition data, compute support in the worker and expose a reader for the UI. A focus-tree mod can own prerequisites and progress and grant effects when the worker validates completion. Authors write derived presentation in Solid, while game rules and their side effects use the simulation boundary. See [Lifecycle hooks](../lifecycle.md) and [Typed entry points](../author-workflow/project-and-build.md#typed-entry-points).

When useful, expose named rule terms and effects before raising the level of integration. A supported approval term can add military strength into the calculation through a documented native or Geo ModForge seam. Setting a custom display score alone would leave every other consumer of approval using the old computation. Removing interest-group support entirely changes the actual algorithm. That requires an identified seam within the calculation, or replacement of the whole relevant function if the contribution is inline.

Treat whole-function replacement as a later adapter capability. Patch only selected native call sites or declarations and dispatch through documented typed hooks. The adapter owns each patch. If later versions support `before`, `after`, `around` or `replace`, define ordering, access to the original operation, receiver/argument/result preservation and how conflicting replacements are reported. Combinations without a defined composition rule require an explicit winner or a conflict error. Verify a read or additive extension first, and then exercise one targeted replacement with a real game consumer. Game updates and unsupported hooks follow [Runtime and compatibility](../runtime-compatibility.md).

Publish capability and version checks where a mod can make a meaningful fallback choice. Deprecate and migrate verified contracts at the SDK boundary, while handling minified identifiers and native signatures inside build adapters. Explain unavailable behavior in terms of the feature and game build the player can identify.
