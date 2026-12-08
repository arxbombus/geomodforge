---

type: Reference
title: Engineering guide
description: Module ownership, dependency layers and the review bar for Geo ModForge implementation.
status: stable

---

# Engineering guide

Give each module group one responsibility. Keep registration, placement and mount lifetime in separate renderer groups. Reuse shared helpers for the same rules and operations, including when two callers would otherwise grow asymmetric copies. Build the minimum gate scope first. Enforce the structure while deferring installer hardening to its assigned work.

## Layers and boundaries

Order each package from lowest to highest as **model < policy < effect < composition**. Models define pure types, schemas and rules. Policy classifies, validates and decides from supplied values or narrow capabilities. Effect leaves implement OS, Electron, file and native access. Composition selects operations and injects effect adapters at entries. Dependencies point to the same or a lower layer along allowed group edges. Policy and effect groups share model definitions. Reject direct imports between policy and effect groups. Composition supplies narrow effect capabilities to policy. For example, `sdk/ui` may import `sdk/project`. The reverse is a layer reversal.

Across packages, use declared named roots and the [package allowlist](plan/architecture.md#package-ownership). Each runtime realm imports its own groups, neutral shared helpers and its allowed dependencies. Neutral runtime helpers depend only on contracts. Realms communicate through projected messages on native transport.

## Three checked graphs

- **Package imports.** Resolve imports, re-exports and type-only edges to actual owners. Verify published roots, built declarations and the CLI bin with external consumers. Reject undeclared edges and default or wildcard source exports.
- **Internal module dependencies.** Check group ownership, layer directions, cycles and each realm's transitive graph, including neutral helpers.
- **Artifact handoffs.** Verify producer and consumer agreement on keys, versions, required role inventory and optional capability groups. Consuming an artifact grants no source-import permission.

## Implementation review

Block reversed layer dependencies, cross-realm imports, deep or relative cross-package imports, duplicated logic, effects inside policy and changes beyond the task scope. Exercise the normal entry points and check the relevant negative cases, including type-only and indirect imports when reviewing boundaries. Use [Project conventions](project-conventions.md) for naming and repository tooling.
