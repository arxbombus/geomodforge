---

type: Plan
title: Example focus-tree framework and submod
description: Contributed focus nodes, provider commands and saved progress in a framework and submod example.
status: draft
sources:

- resource: "Git b528828:docs/plan/mod-dependencies.md, original focus-tree provider and submod example."

---

# Example focus-tree framework and submod

An original HOI4-style focus-tree mod could own the tree renderer, prerequisite validation, focus scheduling and effects. It publishes a capability such as `focusTree.v1` and a catalog schema for stable node IDs, supported conditions and actions. A submod supplies records under `data/focus-nodes/`. The focus-tree provider validates the composed graph before the campaign starts. This lets several content packs use the same engine and editing model.

```json
{
  "id": "pacific-recovery:rebuildPorts",
  "countryKey": "158",
  "prerequisites": ["focus-tree:industrialFoundations"],
  "durationDays": 35,
  "effects": [{ "kind": "grantInfrastructureFund", "amountBn": 20 }]
}
```

This is proposed syntax for `data/focus-nodes/rebuild-ports.json`. The provider owns the capability version separately from its mod package version. A matching package range must also expose the required capability at runtime. JSON schemas and optional TypeScript contracts help the author before packaging, while the runtime verifies identity, version and each contributed definition. Namespacing avoids two content mods accidentally using the same node ID. Unknown prerequisites, conflicting overrides and unsupported effects are reported before progress can be started. Mods adding custom behavior can use [typed lifecycle hooks](../lifecycle.md) and the provider's explicit capability.

The provider owns saved focus progress and completion receipts by country and stable node ID. A submod owns its additional private values. Submods request provider views or commands such as `getProgress` and `startFocus` through the published capability. Granting a reward is an owner-controlled worker operation that records completion and its effects consistently. Where the game already offers a named command, the native dispatcher may be a transport for a deliberately published provider command. See [Campaign storage](../campaign-storage.md) and [Public API and simulation](../public-api.md).

When a content submod is disabled, keep saved references to its nodes. The provider should expose those nodes as unavailable and preserve their progress. Re-enabling a compatible definition can resume it. If a provider update renames IDs, the provider needs a versioned migration or alias. Loading a save without its required gameplay provider should explain the missing dependency before any dependent mod initializes or rewrites state. Verify the exact degraded-load policy before publishing it.
