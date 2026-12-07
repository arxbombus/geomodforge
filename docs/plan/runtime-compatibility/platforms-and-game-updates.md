---

type: Plan
title: Platforms and game updates
description: Platform support, installer scope and compatibility across game builds.
status: draft
sources:

- id: game-platforms
  resource: https://store.steampowered.com/app/940230/Geoplanetical/#sysreq
- id: electron-integrity
  resource: https://www.electronjs.org/docs/latest/tutorial/asar-integrity

---

# Platforms and game updates

The current target is game 1.2.2 (Steam build 27160664) on macOS Apple Silicon. Windows comes later behind the installer platform seam. Platform leaves own discovery, file layout, integrity and signing. The installer applies an approved image to an explicit compatible target, preserves known originals and reports overwrite through status.

Installer hardening is incomplete and deferred. The MVP uses minimal install, status and restore operations and preserves existing durable behavior. Work labeled `hardening-deferred` is tracked at D and F.

Gate B reserves game 1.2.3 (Steam build 27215136) for the bindings-drift study. Review the regenerated pack and report, assemble a new keyed image and admit it explicitly after the game update. Verify the same compiled mod against the new image. A missing optional mapping yields a diagnostic and leaves unrelated UI usable. An overwrite or unknown build requires classification against live bytes before replacement or restore.

See [Bindings and generator](../bindings-generator.md) and the [implementation sequence](../implementation-sequence.md).
