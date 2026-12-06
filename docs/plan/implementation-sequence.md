---

type: Plan
title: Implementation sequence
description: Ordered slices, prerequisites, acceptance checks and unresolved release decisions.
status: draft
---

# Implementation sequence

Begin with a repeatable engine and authoring slice on the supported Windows build. Keep the acceptance tests vertical so they prove that compiled code, the actual game and the public SDK work through their normal entry points. The scope below reflects a self-reviewed design draft. Public contracts need further design and implementation review.

| Slice                               | Dependency                                                                              | Exit criteria                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Engine and authoring             | Scratch evidence and a hand-authored supported adapter.                                 | Install and restore in an isolated Windows copy. Scaffold a mod with a UI definition and typed worker hook exports. Check that the CLI discovers them and keeps renderer and worker output separate. Verify native daily and monthly timing, the real treasury commands, the milestone, and live UI edits. Test the proposed weekly scheduler across save/load and batch advancement before publishing its guarantee. |
| 2. UI, components and routing       | Engine startup, worker session client and renderer mount API.                           | Test standalone route, native slot and whole-page replacement using a real page. Two separate mod packages compose the same widget and page. Verify typed links within a mod, to a provider and to the native Stock Market. Test layout switching, one mount after redraw, close and cleanup, named component imports, keyboard handling and missing route diagnostics.                                               |
| 3. Runtime dependencies and storage | Stable package identity, registration lifecycle and a small worker API.                 | Resolve an original focus-tree provider with two submods in fixtures and the game manager. Prove package version and capability errors, one shared transitive provider, missing and disabled prerequisite handling and single-owner state. Save progress, reopen it, remove and restore a definition and test a provider migration.                                                                                   |
| 4. Data and cache                   | Native initialization and save paths are understood.                                    | From the exported vanilla reference, create a JSON edit and verify the 10,000 bn Swiss starting balance, recalculation, cache reuse and invalidation. Replace one catalog via its folder, verify record removal and check diagnostics for dangling references. A UI edit should keep using the matching checkpoint.                                                                                                   |
| 5. Build and platform compatibility | Working first integrations and known release artifacts.                                 | Exercise restore and Steam overwrite repair. Launch the same compiled mod on Windows and Apple Silicon macOS. Use a second real game build for one generated binding and compare it with hand-authored coverage. Confirm unsupported-build behavior.                                                                                                                                                                  |
| 6. Workshop and shared libraries    | Game-manager graph and player-facing packaging pipeline.                                | Publish through the verified Workshop flow, test required notices and activation, then measure one shared large provider with two consumers and its embedded fallback. Players load the package without separate mod installs or a system Node runtime.                                                                                                                                                               |
| 7. Scenarios and systems            | World and catalog providers, named worker and renderer bindings and save compatibility. | Edit ownership on existing geometry, then build a small fictional world from editable [map inputs](map-data.md). Prove map picking and movement, a new calendar input and one replacement system. Save and reopen both. Verify world-specific routes, dependencies and checkpoint isolation. See [Scenarios and total conversions](total-conversions.md).                                                             |

The generator starts after the first engine integrations pass. Treat compatibility expansion and Workshop as release work after the first internal scratch-to-SDK prototype. Total conversion is a long-term design requirement. Identify restrictive Earth, calendar and catalog assumptions in the first bindings so the later scenario work can replace them explicitly.

## Checks that cross the slices

- Use repository tooling for type, lint, build and interface checks. Test compiled artifacts as well as source-level logic.
- Exercise the native ledger, native UI queries and real save writer with isolated profiles or game copies. Verify the known correct behavior for success, incompatible packages, invalid input, unmount, failed migration and a failed install. Preserve the user's game and saves during validation.
- Compare attach and update costs, cold launch, live UI edits and campaign initialization against actual game baselines. Measure bundled bytes, application memory and repeated evaluation for shared libraries. A standalone framework benchmark is context.
- Validate the public docs with a small author task and a compatibility failure. The reader should find a supported screen or capability, complete the standard registration and understand the diagnostics without reading implementation internals.

## Decisions to revisit with evidence

- Public SDK surface and exact package exports after two genuine author examples.
- Game-manager packaging and publisher changes required to stage compiled UI, worker and dependency metadata correctly.
- Runtime save metadata and the behavior when a previously required campaign provider is absent.
- ABI and distribution choice for shared libraries beyond the first measured provider.
- How much generated binding discovery and source matching saves on a real game update.
- Native page coverage, including features that must be present before an editable template is advertised as complete.
