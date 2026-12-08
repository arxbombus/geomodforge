---

type: Plan
title: Platforms and game updates
description: Platform qualification, installer scope and the latest Steam build support policy.
status: draft
sources:

- id: game-platforms
  resource: https://store.steampowered.com/app/940230/Geoplanetical/#sysreq
- id: electron-integrity
  resource: https://www.electronjs.org/docs/latest/tutorial/asar-integrity

---

# Platforms and game updates

Gate A targets game 1.2.2 (Steam build 27160664) on macOS Apple Silicon. Windows comes later behind the installer platform seam. Platform leaves own discovery, file layout, integrity and signing. The installer applies an approved image to an explicit compatible target, preserves known originals and reports overwrite through status.

Installer hardening is incomplete and deferred. The MVP uses minimal install, status and restore operations and preserves existing durable behavior. Work labeled `hardening-deferred` is tracked at D and F.

The support policy agreed on 2026-12-08 gives each framework release exactly one supported game build, the latest Steam build for the qualified platform. Players on an older game build use the matching older framework release. There is no LTS or side-by-side game build support.

Mods target the public SDK. A game update ships a framework release with a regenerated bindings pack. Compiled mods keep working without a rebuild unless the public API changes or the game removes the underlying feature.

After a Steam auto-update, the runtime refuses the unknown build and reports a clear status. The game runs unmodded until a matching framework release is available. This gap is an accepted cost. Automatic bindings regeneration keeps it short. An overwrite or unknown build requires classification against live bytes before replacement or restore.

Gate B proves automatic bindings regeneration on game 1.2.3 (Steam build 27215136). Review the regenerated pack and report, assemble the release image for the supported build and verify the same compiled mod without rebuilding it. A missing optional mapping yields an actionable diagnostic and leaves unrelated UI usable.

See [Bindings and generator](../bindings-generator.md) and the [implementation sequence](../implementation-sequence.md).
