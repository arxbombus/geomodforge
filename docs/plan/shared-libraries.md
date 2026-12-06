---

type: Plan
title: Shared JavaScript dependencies
description: Tree shaking, shared runtime libraries, Workshop providers and exact-copy fallbacks.
status: draft
sources:

- id: rolldown
  resource: https://rolldown.rs/in-depth/external-modules
- id: shaking
  resource: https://rolldown.rs/in-depth/dead-code-elimination
- id: module-identity
  resource: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules/Module_graph#module_caching
- id: npm
  resource: https://docs.npmjs.com/cli/v11/configuring-npm/package-json/

---

# Shared JavaScript dependencies

Authors install and import packages in an ordinary TypeScript project. ModKit builds compiled JS, CSS and assets before the player receives a mod. Vite and Rolldown follow the imports and remove unused side-effect-free code where the package and its exports allow it. Players load packages with their runtime dependencies already resolved locally.

Use three delivery paths.

| Dependency                                  | Delivery                                                                                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Solid, the ModKit SDK and common components | Provide a tested version through the runtime. Compile against that contract and use the same Solid runtime where contexts and components are shared. |
| Ordinary module                             | Bundle and tree-shake privately within the mod. Its version is local to that bundle.                                                                 |
| Deliberately shared large module            | Build once for a known target, publish a versioned provider, and have consuming mods resolve that exact prebuilt artifact.                           |

Two independent builds can tree-shake the same library differently. They can still each include a large common engine. Conversely, two small private imports can cost less than a single shared full distribution. Use a build size report and usage evidence to choose large share candidates. Browser-useful JS and Solid-compatible libraries can normally be bundled subject to game runtime capabilities. React-specific components require React's own runtime and integration. Platform-native Node add-ons require an Electron-compatible binary and separate platform validation, so defer them from the first supported release.

## Provider and fallback proposal

Start with a small opt-in catalog of reproducible shared builds. A catalog entry identifies the package, version, target realm, resolved transitive and peer inputs, and artifact digest. The project's lockfile still controls what the author built with. A CLI build can recognize a matching opted-in artifact, mark it external and generate a dependency on the matching runtime provider. No author should need to manually map import URLs. The game manager handles any separate Workshop provider through [Mod dependencies and submods](mod-dependencies.md).

At runtime, accepted imports resolve to one normalized local module location for the exact artifact. The renderer then shares the cached module for that location. Each mod can create its own instance of a chart or widget. A second version of a pure library can resolve separately by artifact identity. The renderer and simulation worker have distinct execution contexts and load their own compatible variants. Keep libraries with global side effects or mutable singleton semantics private unless the provider contract explicitly supports sharing. The scratch renderer loads an IIFE and the worker loads CommonJS. Verify shared ES module loading or an equivalent explicitly versioned loader through the real game's local asset transport before choosing the production packaging format.

A self-contained fallback may ship the library as its own prebuilt file. The loader can reuse an exact matching artifact by digest among mods that include it. Steam would still download each mod's embedded fallback separately. To save download bytes as well as repeated evaluation, distribute the provider once through ModKit or a shared Workshop item. Give separately installable versions distinct provider IDs if both must coexist. A provider-only package has a hard dependency and is blocked if the exact artifact is missing. A fallback package can treat the external provider as optional because the declared local artifact satisfies the requirement. Resolve by exact artifact identity at runtime.

This approach uses standard [npm dependency roles](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/), [Rolldown externals](https://rolldown.rs/in-depth/external-modules) and the renderer's [module cache](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules/Module_graph#module_caching). Rolldown's [dead-code elimination](https://rolldown.rs/in-depth/dead-code-elimination) remains useful for ordinary bundled code.

First verify that independently built mods can load together with private dependencies and a single framework runtime. Then test one large provider with two independently built consumers. Measure Workshop package size, local artifact size, parse/evaluation counts, startup and memory separately. Compare against the two tree-shaken private bundles, test different versions side by side, and test exact fallback reuse and a missing provider.
