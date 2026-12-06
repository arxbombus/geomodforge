---

type: Plan
title: Mod dependencies and submods
description: Native mod-manager integration, versioned provider contracts and a focus-tree submod example.
status: draft
sources:

- id: native-registry
  resource: "Installed Geoplanetical 1.2.2, electron/mods/mod-manifest.js, mod-registry.js and mod-management.js."
- id: workshop
  resource: https://partner.steamgames.com/doc/api/ISteamUGC#AddDependency

---

# Mod dependencies and submods

**Use ModKit's mod manifest for required game mods and `package.json` for author-side packages.** A submod declares the provider's game mod ID and a supported version range. The game manager shows how to find the provider and activates it ahead of the submod. An optional npm package can give the author types and schema helpers at build time. The compiled submod resolves its actual provider inside the game.

## What the game already supplies

In the inspected 1.2.2 build the native `mod.json` accepts a `requires` array of IDs. The game's registry performs stable topological ordering, blocks missing, disabled or invalid required IDs, and detects cycles or blocked dependency chains. The ID alone carries no version range. Duplicate native IDs are rejected. The native manifest validates its allowed fields, so ModKit needs a compatible way to deliver richer metadata and compiled assets. Workshop can record a dependency between two items. Steam treats the relationship as soft, so a Workshop link does not establish that the required content is present, compatible or enabled. See the [Steam Workshop dependency API](https://partner.steamgames.com/doc/api/ISteamUGC#AddDependency).

## Proposed author and player flow

```ts
import { defineMod } from "@geoplanetical-modkit/sdk";

export default defineMod({
  id: "pacific-recovery",
  version: "0.1.0",
  requires: { "focus-tree": "^1.2.0" },
});
```

1. The build emits the native required IDs into `mod.json` and compiles the version constraints and capabilities into ModKit runtime metadata. Extend the game's packaging and discovery path explicitly so this metadata is validated and shipped. Check the publisher with real artifacts before promising that companion files travel through Workshop.
2. Reuse the native registry and **Manage Mods** as the activation surface. Extend it to display the installed provider version, the requested range and the affected consumers. If a dependency is installed but disabled, offer an enable plan in the game manager. If missing and the item ID is known, link to Workshop. Automatic subscription is a later integration once the supported workflow is verified.
3. Resolve the graph before any ModKit entry runs. For the first release, load one installed version per game mod ID. All active required ranges must accept that version. Report incompatible versions, duplicate IDs and cycles before executing the affected mods. Preserve the preferred game load order among mods whose prerequisites are already satisfied.
4. Keep optional integrations explicit. If a compatible optional provider is active, load it first and enable that integration. If absent, disabled or incompatible, the main mod can run without the optional integration. An optional edge that would create a cycle may be skipped with an attributed diagnostic. An unsatisfied hard dependency blocks the dependent and its required consumers.
5. In the manager, show what disabling a required provider will also deactivate. Keep Workshop subscription, a mod's enabled state and saved campaign data independent. Preserve persistent gameplay state across failed dependency resolution and unsubscribe.

A mod can ship an optional author-side contract package with TypeScript declarations, schema helpers and route references. Put a types-only package in `devDependencies` and import its types with `import type`. Put executable author libraries in normal `package.json` dependencies and bundle them per the [library plan](shared-libraries.md). Resolve the declared runtime version and capability independently of the npm version. A published route follows the same provider dependency and version checks, with a runtime availability result for the current campaign. See [Routing](routing.md).

## Example focus-tree framework and submod

An original HOI4-style focus-tree mod could own the tree renderer, prerequisite validation, focus scheduling and effects. It publishes a capability such as `focusTree.v1` and a catalog schema for stable node IDs, supported conditions and actions. A submod supplies records under `data/focusNodes/`. The focus-tree provider validates the composed graph before the campaign starts. This lets several content packs use the same engine and editing model.

```json
{
  "id": "pacific-recovery:rebuildPorts",
  "countryKey": "158",
  "prerequisites": ["focus-tree:industrialFoundations"],
  "durationDays": 35,
  "effects": [{ "kind": "grantInfrastructureFund", "amountBn": 20 }]
}
```

This is proposed syntax for `data/focusNodes/rebuildPorts.json`. The provider owns the capability version separately from its mod package version. A matching package range must also expose the required capability at runtime. JSON schemas and optional TypeScript contracts help the author before packaging, while the runtime verifies identity, version and each contributed definition. Namespacing avoids two content mods accidentally using the same node ID. Unknown prerequisites, conflicting overrides and unsupported effects are reported before progress can be started. Mods adding custom behavior can use [typed lifecycle hooks](lifecycle.md) and the provider's explicit capability.

The provider owns saved focus progress and completion receipts by country and stable node ID. A submod owns its additional private values. Submods request provider views or commands such as `getProgress` and `startFocus` through the published capability. Granting a reward is an owner-controlled worker operation that records completion and its effects consistently. Where the game already offers a named command, the native dispatcher may be a transport for a deliberately published provider command. See [Campaign storage](campaign-storage.md) and [Public API and simulation](public-api.md).

When a content submod is disabled, keep saved references to its nodes. The provider should expose those nodes as unavailable and preserve their progress. Re-enabling a compatible definition can resume it. If a provider update renames IDs, the provider needs a versioned migration or alias. Loading a save without its required gameplay provider should explain the missing dependency before any dependent mod initializes or rewrites state. Verify the exact degraded-load policy before publishing it.

## Why this approach

An npm-only relationship helps a local TypeScript project locate code and types. The game manifest supplies the Workshop identity and activation requirement. A raw shared state object would couple extensions directly to private save schemas. A versioned provider contract keeps runtime dependencies visible in the game manager and gives the provider room to migrate internal state under its stable game mod ID.

Validate with a provider, two independently built submods and a saved campaign. Check missing and disabled providers, incompatible ranges, a cycle, a shared transitive dependency and conflicting focus IDs. Confirm that both submods can extend the same provider, exchanging only declared data and calls. Save during one focus, remove its definition, restore it, and verify that recorded rewards never run twice. Repeat with a compatible provider upgrade and a failed migration.
