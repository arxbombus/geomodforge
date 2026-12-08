---

type: Plan
title: Proposed Geo ModForge storage contract
description: Inter-mod storage access, compatibility and persistence tests.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/campaign-storage.md, candidate B against baseline 7348fc4."
- id: native-storage
  resource: "Installed Geoplanetical 1.2.2, resources/mod-kit/modding.txt, Memory and script lifecycle sections, simulation snapshot and save writer."

---

# Proposed Geo ModForge storage contract

An owner mod publishes any inter-mod read or action through a versioned capability. Consumers get a snapshot of agreed fields or request a worker command, and the owner governs writes. A declared dependency orders loading and gives the consumer access to the published contract. The native runtime indexes mod state by ID and exposes the current mod's entry through its getter. Geo ModForge should keep that ownership model. The native host command dispatcher can be a route for intentionally published commands where it fits. See [Mod dependencies and submods](../mod-dependencies.md).

Preserve the last valid state if a migration fails and attribute the failure to the provider and version. Disable dependent behavior that would write inconsistent state and preserve prior bytes through save or recovery. Retain inactive mod state and stable IDs when possible. If a campaign depends on missing or incompatible gameplay code, expose the reason before unsafe activation and require the player to resolve it. Historical progress should remain readable after the provider returns. A mod that only supplies UI can have a lighter compatibility policy than a mod whose rules determine durable progress.

Record the world ID, scenario ID and relevant provider versions in the campaign compatibility metadata. Resolve those dependencies before restoring worker state or migrating IDs. Loading a different world starts its own campaign unless a migration explicitly understands both worlds. See [Scenarios and total conversions](../total-conversions.md).

Test two separate saves, a load of the same save, disable and re-enable, migration success and failure, and recovery from a rejected write. For the first persistent treasury example, store a one-time milestone flag in the worker and verify that load and later threshold crossings respect it. The existing scratch threshold fires on each eligible crossing.
