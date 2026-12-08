---

type: Plan
title: Implementation sequence
description: Gates A–G, their prerequisites and acceptance evidence, and the twelve Gate A seeds.
status: stable

---

# Implementation sequence

Gate A is the local-author MVP on game 1.2.2 (Steam build 27160664) on macOS Apple Silicon. Gate B follows A and proves automatic bindings regeneration on game 1.2.3 (Steam build 27215136) under the [latest Steam build support policy](runtime-compatibility/platforms-and-game-updates.md). The table gives gate order and prerequisites. B and F can proceed independently of C–E. Windows comes later behind the installer platform seam.

| Gate | Prerequisite | Where the change lands | Observable structural test |
| --- | --- | --- | --- |
| A · Installed engine | Isolated supported Mac specimen | contracts and sdk define the boundary. bindings, runtime, authoring and release assembly produce the engine and mod. installer and cli deliver them. | Normal launch with tools closed, one independently observed credit, paired UI edit, invalid edit retains the page, second independent mod on the same install, known-original restore and overwrite classification. |
| B · Game update | A | Run [automatic bindings regeneration](bindings-generator.md) on 1.2.3, review unresolved entries and assemble the release image for the supported build from the reviewed pack. The installer admits the matching build. | The same compiled mod works without rebuilding against the SDK. Missing optional mapping has an actionable result while unrelated UI runs. |
| C · Composable UI | A | Extend sdk/ui, runtime/renderer/contributions and the compiler linkage manifest. Add components for host controls/context and extend the declared registration contract when multiple contributions are needed. | Two independently compiled mods contribute to named destinations, share one host component graph, navigate and dispose independently. Existing single-page registration remains consumable. |
| D · Providers and saves | A | Extend authoring/compile with authored native worker roles, sdk/gameplay with versioned provider declarations, main/activation with ordered requirements, worker/enrollment and worker/campaign with readiness and native saved state. | A focus-tree provider and consumer start, save and reopen together. Missing a required provider blocks that campaign with a reason before it proceeds. |
| E · Editable data | D | bindings/emission exports build-keyed reference records. authoring/content-input compiles editable JSON. content resolves the actual ordered set for worker/initialization before native construction. | Changing an opening value affects a new campaign. Removing a base ID by whole-catalog replacement keeps it absent. Native initialization cannot silently reintroduce defaults. |
| F · Player distribution | A | scripts/release packages the supported player CLI/image. authoring/distribution alone prepares the compiled role inventory; runtime main/publication passes it to the game's native publisher. Main applies source-appropriate consent evidence. | A clean profile without author tools installs, downloads the Workshop mod, grants native and renderer approval, launches, checks status and restores. Qualify and advertise only the demonstrated platform/build. |
| G · Worlds and systems | C, D, E | Extend content/worlds, authored geometry compilation, main scenario activation, worker initialization/system providers, campaign compatibility and renderer world-bound contributions. | A compiled world, alternate system and conversion submod start together. A second scenario rejects incompatible saves and does not inherit world-specific UI. |

Installer hardening is incomplete and deferred. Gate A delivers the minimal installer needed to install, inspect and restore the MVP while preserving existing durable behavior. Deferred hardening is tracked with the `hardening-deferred` label at D and F.

## Gate A seeds

1. Establish internal interchange, shared version matching and repository source-owner checks (TASK-0157).
2. Publish the named SDK root and verify an external TSX consumer against built declarations (TASK-0158).
3. Share read-only ASAR access while retaining independent inspection and locked staging checks (TASK-0159).
4. Select the authorized isolated Mac qualification copy, then generate the deterministic keyed pack and required report with separate boot and optional treasury evidence (TASK-0160, TASK-0161).
5. Build four isolated runtime entries with native eligibility, scoped renderer consent and revocable local pairing (TASK-0162).
6. Connect native enrollment and authoritative treasury read and positive credit to the ordinary page mount. Produce candidate compiler linkage and worker recipe (TASK-0163).
7. Compose the guarded release image and start the minimal external TSX consumer in parallel. The consumer also emits the candidate native worker fixture (TASK-0164, TASK-0165).
8. Install and restore the approved Mac image through existing signed staging and transaction. Classify overwrite through status (TASK-0166).
9. Join installer and minimal consumer for ordinary Mac qualification. Observe native rules membership, one independently confirmed credit and ordinary script/style delivery before freezing both compiler artifacts (TASK-0167).
10. Finish native-folder build and paired UI development on those qualified artifacts using one compiler (TASK-0168).
11. Ship the built CLI and two independent external examples. Migrate private callers and enable the architecture check (TASK-0169).
12. Verify the complete installed author loop with tools closed at launch, campaign replacement, independent finance observation, valid and invalid paired edits, a second mod on the same install, restore and recognized overwrite (TASK-0170). Record attach cost against the clean baseline.

TASK-0171 follows seed 12 for combined Gate A review and sanity verification. The image, installation and paired feed designs are bounded within their respective tasks. Earlier scratch results establish feasibility. Gate A's native credit and ordinary Mac page delivery still require qualification. Follow [Agent roles](../agent-roles.md) for review and approval.
