---

type: Plan
title: Activation and dependency contracts
description: Launch, campaign activation, dependency contracts and release gates.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/architecture.md, candidate B against baseline 7348fc4."

---

# Activation and dependency contracts

The first joint contract is a package activation image. It records ordered native IDs, versions and dependency edges, grants, compatible adapter, role digests and schema versions. Main selects it once per launch. A campaign additionally receives an owner token, resolved scenario/world/system inputs and a state-compatibility decision. Renderer revision is independent of campaign identity. Exclude UI CSS/markup from init fingerprints; include any change capable of changing the solved world. A state schema version is distinct from the package and artifact ABI versions. A save records stable provider/world/system IDs plus compatible versions and schema information, and missing providers preserve their data. A consumer invokes a provider's versioned capability through its owner. This supports a submod without giving it write access to another mod's state.

Dependency direction: release profile and neutral contracts → installer/main/CLI → approved renderer and sandbox worker entries → typed clients/components → composition, providers and storage → data/cache/worlds → replaceable scenarios and systems. Distribution work can begin after the first real package exists and must close before making player Workshop claims. Keep release engineering separate from author-visible API changes. Each gate in [Implementation sequence](../implementation-sequence.md) ends in review of the combined artifact and its real game evidence.
