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

**Use Geo ModForge's mod manifest for required game mods and `package.json` for author-side packages.** A submod declares the provider's game mod ID and a supported version range. The game manager shows how to find the provider and activates it ahead of the submod. An optional npm package can give the author types and schema helpers at build time. The compiled submod resolves its actual provider inside the game.

## What the game already supplies

In the inspected 1.2.2 build the native `mod.json` accepts a `requires` array of IDs. The game's registry performs stable topological ordering, blocks missing, disabled or invalid required IDs, and detects cycles or blocked dependency chains. The ID alone carries no version range. Duplicate native IDs are rejected. The native manifest validates its allowed fields, so Geo ModForge needs a compatible way to deliver richer metadata and compiled assets. Workshop can record a dependency between two items. Steam treats the relationship as soft, so a Workshop link does not establish that the required content is present, compatible or enabled. See the [Steam Workshop dependency API](https://partner.steamgames.com/doc/api/ISteamUGC#AddDependency).

## Proposed author and player flow

```ts
import { defineMod } from "@geomodforge/sdk";

export default defineMod({
  id: "pacific-recovery",
  version: "0.1.0",
  requires: { "focus-tree": "^1.2.0" },
});
```

1. The build emits the native required IDs into `mod.json` and compiles the version constraints and capabilities into Geo ModForge runtime metadata. Extend the game's packaging and discovery path explicitly so this metadata is validated and shipped. Check the publisher with real artifacts before promising that companion files travel through Workshop.
2. Reuse the native registry and **Manage Mods** as the activation surface. Extend it to display the installed provider version, the requested range and the affected consumers. If a dependency is installed but disabled, offer an enable plan in the game manager. If missing and the item ID is known, link to Workshop. Automatic subscription is a later integration once the supported workflow is verified.
3. At Gate D, resolve the provider graph over native-eligible mods before activating dependent behavior. Use one installed version per native mod ID. Require active version ranges to agree, report incompatible versions, duplicate IDs and cycles, and preserve native preferred order among otherwise eligible peers. Check provider readiness in the worker.
4. Keep optional integrations explicit. If a compatible optional provider is active, load it first and enable that integration. If absent, disabled or incompatible, the main mod can run without the optional integration. An optional edge that would create a cycle may be skipped with an attributed diagnostic. An unsatisfied hard dependency blocks the dependent and its required consumers.
5. In the manager, show what disabling a required provider will also deactivate. Keep Workshop subscription, a mod's enabled state and saved campaign data independent. Preserve persistent gameplay state across failed dependency resolution and unsubscribe.

A mod can ship an optional author-side contract package with TypeScript declarations, schema helpers and route references. Put a types-only package in `devDependencies` and import its types with `import type`. Put executable author libraries in normal `package.json` dependencies and bundle them per the [library plan](shared-libraries.md). Resolve the declared runtime version and capability independently of the npm version. A published route follows the same provider dependency and version checks, with a runtime availability result for the current campaign. See [Routing](routing.md).

### Gate D package intake

Gate A uses independent mods. Gate D resolves versioned providers among native-eligible mods and checks readiness in the worker. Qualify focus-tree sharing through start, save and reopen. Block campaigns missing a required provider and explain why.

Native consent is by ID and exact version label in `electron/mods/mod-registry.js:codeModAwaitsConsent`. Retain that gate for native and Geo ModForge code, including renderer-only packages with a generated format-3 worker stub. Bind each launch to verified content digests. Managed packages and worker changes take effect on the next native launch when the launch capture changes. Local renderer development has an explicit profile-and-package opt-in and a pinned worker contract. It cannot grant consent, enable another package or refresh Workshop code.

For Workshop, extend the native `mod-workshop.js:stageContent` path and its staged `prepareModContent` check together. Capture a publish token over the full compiled inventory and bind the thumbnail/preview to that revision. Verify required bytes, local and subscribed-source discovery, version consent and just-downloaded package activation before claiming Workshop support.

## Why this approach

An npm-only relationship helps a local TypeScript project locate code and types. The game manifest supplies the Workshop identity and activation requirement. A raw shared state object would couple extensions directly to private save schemas. A versioned provider contract keeps runtime dependencies visible in the game manager and gives the provider room to migrate internal state under its stable game mod ID.

Validate with a provider, two independently built submods and a saved campaign. Check missing and disabled providers, incompatible ranges, a cycle, a shared transitive dependency and conflicting focus IDs. Confirm that both submods can extend the same provider, exchanging only declared data and calls. Save during one focus, remove its definition, restore it, and verify that recorded rewards never run twice. Repeat with a compatible provider upgrade and a failed migration.

## Detail page

- [Focus-tree framework and submod](mod-dependencies/focus-tree.md) covers contributed nodes, provider commands and saved progress.

Browse the [detail index](mod-dependencies/index.md).
