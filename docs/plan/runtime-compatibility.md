---

type: Plan
title: Runtime and compatibility
description: One-time installation, platform targets, game-update adapters and generated bindings.
status: draft
sources:

- id: node-policy
  resource: https://nodejs.org/en/about/previous-releases

---

# Runtime and compatibility

Players install the Geo ModForge runtime once. Thereafter the game loads enabled compatible packages through its normal manager. A compiled package targets the game's bundled Chromium renderer or embedded Node simulation worker, as appropriate. Player installation should be self-contained across supported platforms. It should require neither a system Node install nor the scratch Python and arx-geomods checkout. The author's `geomodforge dev` uses a separate Node process for watching and compiling. Gameplay code still runs in the game's worker.

Keep **Node 24 LTS** as the proposed initial author support line and use the repository's **24.23.0** pin for reproducible builds. Advertise a lower minimum only after exercising the entire toolchain there. Set mod runtime build targets from the Electron versions embedded in the supported game builds. Verify those targets before freezing them. See the [Node release schedule](https://nodejs.org/en/about/previous-releases).

## Details

Browse the [detail index](runtime-compatibility/index.md).

- [Platforms and game updates](runtime-compatibility/platforms-and-game-updates.md) covers platform verification, installer scope, and compatibility across game builds.
- [Windows installation and recovery](runtime-compatibility/windows-installation.md) covers release validation, staged replacement, recovery, and launch attempts during installation and restore.
- [Apple Silicon installation and recovery](../macos-fixtures.md#native-installer-and-recovery) covers Steam discovery, bundle signing, recovery, and isolated Steam launch checks.
