---

type: Plan
title: Runtime and compatibility
description: One-time installation, platform targets, game-update adapters and generated bindings.
status: draft
sources:

- id: game-platforms
  resource: https://store.steampowered.com/app/940230/Geoplanetical/#sysreq
- id: electron-integrity
  resource: https://www.electronjs.org/docs/latest/tutorial/asar-integrity
- id: node-policy
  resource: https://nodejs.org/en/about/previous-releases

---

# Runtime and compatibility

Players install the ModKit runtime once. Thereafter the game loads enabled compatible packages through its normal manager. A compiled package targets the game's bundled Chromium renderer or embedded Node simulation worker, as appropriate. Player installation should be self-contained across supported platforms. It should require neither a system Node install nor the scratch Python and arx-geomods checkout. The author's `geomodkit dev` uses a separate Node process for watching and compiling. Gameplay code still runs in the game's worker.

Keep **Node 24 LTS** as the proposed initial author support line and use the repository's **24.23.0** pin for reproducible builds. Advertise a lower minimum only after exercising the entire toolchain there. Set mod runtime build targets from the Electron versions embedded in the supported game builds. Verify those targets before freezing them. See the [Node release schedule](https://nodejs.org/en/about/previous-releases).

## Platforms

Start verified release work on Windows x64. Test macOS on the user's Apple Silicon Mac with the same compiled mod artifact. Separate game discovery, installation paths, archive integrity handling, signing behavior and local development transport into platform-specific code where needed. Steam lists Windows and Apple Silicon macOS. Proton requires separate verification. See [Geoplanetical on Steam](https://store.steampowered.com/app/940230/Geoplanetical/#sysreq) and [Electron ASAR integrity](https://www.electronjs.org/docs/latest/tutorial/asar-integrity).

An installer upgrade or repair is scoped to supported files and a known pristine build. Verify the target, stage changes before commit, record baseline hashes and preserve an exact restore route for that installation. Handle close/start races and partial failures consistently. Keep user data and game saves outside the modified artifact set. Test arbitrary Steam library locations and protect paths and file permissions. Decide how to distribute the runtime or installer through Workshop after validating the actual upload and user flow.

## Game updates

Keep the adapter version and the public SDK version independent. A game update may replace the bootstrap, rename internals or change their behavior. Detect the installed build using its identity and relevant source hashes. A repair on a known build uses its verified adapter. Avoid restoring an old backup over new Steam files. On an unknown build, surface the compatibility error and leave a usable vanilla launch path. A known adapter can expose a missing optional capability with clear diagnostics. Required bootstrap or save failures need a clean refusal or recovery path.

After the first engine features work, use the [bindings and generator plan](bindings-generator.md) to regenerate some build-facing adapters. The generator is a maintainer tool that reduces repair work from minifier or layout changes. Runtime support still depends on a tested artifact and an install or repair path. Mod authors should only need to change their sources when their public contract or capability requirement changes.

Verify install, launch, repeated enable and disable, uninstall, restore, Steam overwriting patched files, repair, rejected unsupported builds and recovery from an interrupted update. Run the same compiled mod against two supported game builds and on both supported platforms before claiming that compatibility scope.
