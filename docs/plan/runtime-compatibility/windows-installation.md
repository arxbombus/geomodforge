---

type: Plan
title: Windows installation and recovery
description: Release validation, staged replacement, game-state checks and recovery.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/runtime-compatibility.md, candidate B against baseline 7348fc4."

---

# Windows installation and recovery

This draft records a Windows-specific design and source installer evidence. Windows qualification follows the MVP through the [platform seam](platforms-and-game-updates.md). The [accepted sequence](../implementation-sequence.md) governs current release and qualification scope.

## Windows transaction and release profile

Distribute a self-contained Windows x64 installer/restore executable and an integrity-checked runtime payload. Author Node, pnpm, Python and the sibling checkout belong outside the player installation. Discover Steam libraryfolders.vdf and appmanifest_940230.acf or accept an explicit game root. Validate the resolved root, bundled package version, executable architecture, release build and expected SHA-256 of each original target including the executable, entire archive and loose worker. Read package.json, packed entries and loose-file integrity records, check each binding has its required cardinality and scope, and validate the executable integrity carrier matches the unmodified ASAR header. Pinned profile inputs come from an independently clean copy. In a non-Steam test copy, pass the captured matching Steam manifest as evidence and still enforce binary fingerprints. Distinguish unsupported build, modified known build and exact already-installed receipt. Refuse unknown combinations before making any filesystem change in the target or profile, including directory creation. Check/read status never mutates a backup.

The first implementation favors full staged file replacement on the target volume. Budget space for a roughly 4 GB archive plus backups and staged files; report required/free space before installation. Place a transaction lock under a Geo ModForge-owned per-user root keyed by canonical game root after successful read-only eligibility checks. With exclusive ownership and game closed, recheck identity, free space, hashes and change permissions. Stage patched packed entries, loose worker and matching integrity carrier; verify an independent reader can resolve them all. Verify every runtime payload hash. Save original bytes for each affected file, including the executable; record old/new whole-file digests, file inventory, root, adapter and runtime version in a flushed journal before the first target replacement. The runtime bootstrap only enables an installed generation with a committed receipt. Keep the game closed during installation, recovery and restore. Check for a running game during preflight and before each replacement. Verify original hashes before the first swap.

Replace on the same volume using the flushed old/new digest manifest. Verify the complete set and sample game state before writing the committed receipt. A second run recovers a mix of known old/new digests by restoring the prior set before retry. Restore succeeds only for the recorded base, known installed files and intact backups. Preserve unrelated modules, saves, mods and existing unrelated backup chains. A modified third-state file halts writes and identifies the specific mismatch. After a Steam update, classify the full new set first; an entirely new clean supported release can get a new install transaction; require an independently repaired clean game for mixed/unrecognized states. Never overlay old executable/ASAR bytes on a new release. Keep recovery information until full original hashes and a normal unmodified boot have been verified on the test copy. Test install twice, restore twice, interruptions at each swap, disk exhaustion during staging, third-party changed bytes, concurrent installer requests and files already changed by a Steam update.

Ship the first adapter only after measuring the game's actual embedded Electron/Chromium/worker Node versions in the isolated copy and compiling for their supported syntax and APIs. Use pnpm 12.27.0 and Node 24.23.0 for reproducible author tooling. On Apple Silicon, verify bundle layout, plist integrity, code signing/notarization and Gatekeeper launch/restore on a real machine, and repeat the same compiled-package proof. Validate automatic regeneration on a new real game build for a subsequent framework release, including absent or ambiguous matches. Neither a renamed fixture nor Rosetta execution qualifies for those gates.

## Source installer publication

Pass the isolated game directory and Steam manifest with `--game-root` and `--manifest-path`. Bare `install` publishes the loose worker, archive and executable in that order under one lock. Use `install --check-only` to check readiness or `status` for read-only classification. Publication retains the prepared journal and backups after every stop. A sibling `receipt.json` commits the verified set and records the SHA-256 of the exact `journal.json` bytes. Recovery and restore are tracked separately.

## Launch attempts during Windows replacement

A launch between checks may read mixed files. Check game state before each replacement. Stop on running or unknown state, unexpected changes or failed replacement. Keep the manifest and backups. Close the game, then rerun or restore to recover originals from recognized digests.

On a disposable copy, launch between replacements in both directions. Keep the game alive through the next check and verify the stop. Close the game, recover originals, compare hashes and boot.

Operating precondition (decided 2026-12-07): install and interrupted recovery are supported only while no other writer (Steam update or verify, mod tools, manual copies) touches the game folder. Foreign concurrent writers are out of scope. The installer detects and preserves a foreign occupant or third-state file and halts, but does not guarantee exclusion against foreign writers or engineer against their races. Document this precondition for players.
