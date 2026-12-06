---

type: Plan
title: Windows installation and recovery
description: Release validation, staged replacement, launch exclusion and recovery.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/runtime-compatibility.md, candidate B against baseline 7348fc4."

---

# Windows installation and recovery

## Windows transaction and release profile

Distribute a self-contained Windows x64 installer/restore executable and an integrity-checked runtime payload. Author Node, pnpm, Python and the sibling checkout belong outside the player installation. Discover Steam libraryfolders.vdf and appmanifest_940230.acf or accept an explicit game root. Validate the resolved root, bundled package version, executable architecture, release build and expected SHA-256 of each original target including the executable, entire archive and loose worker. Read package.json, packed entries and loose-file integrity records, check each binding has its required cardinality and scope, and validate the executable integrity carrier matches the unmodified ASAR header. Pinned profile inputs come from an independently clean copy. In a non-Steam test copy, pass the captured matching Steam manifest as evidence and still enforce binary fingerprints. Distinguish unsupported build, modified known build and exact already-installed receipt. Refuse unknown combinations before making any filesystem change in the target or profile, including directory creation. Check/read status never mutates a backup.

The first implementation favors full staged file replacement on the target volume. Budget space for a roughly 4 GB archive plus backups and staged files; report required/free space before installation. Place a transaction lock under a ModKit-owned per-user root keyed by canonical game root after successful read-only eligibility checks. With exclusive ownership and game closed, recheck identity, free space, hashes and change permissions. Stage patched packed entries, loose worker and matching integrity carrier; verify an independent reader can resolve them all. Verify every runtime payload hash. Save original bytes for each affected file, including the executable; record old/new whole-file digests, file inventory, root, adapter and runtime version in a flushed journal before the first target replacement. The runtime bootstrap only enables an installed generation with a committed receipt. Require the game to remain closed throughout multi-file changes; individual renames cannot make this multi-file operation atomic. On Windows verify handles/locks permit replacement, and recheck a concurrently started game before swaps. Document recovery if the player attempts launch during installation.

Replace on the same volume, advance and flush the journal per file, then re-read and verify the committed set. A second run recovers a mix of known old/new digests by restoring the prior set before retry. Restore succeeds only for the recorded base, known installed files and intact backups. Preserve unrelated modules, saves, mods and existing unrelated backup chains. A modified third-state file halts writes and identifies the specific mismatch. After a Steam update, classify the full new set first; an entirely new clean supported release can get a new install transaction; require an independently repaired clean game for mixed/unrecognized states. Never overlay old executable/ASAR bytes on a new release. Keep recovery information until full original hashes and a normal unmodified boot have been verified on the test copy. Test install twice, restore twice, interruptions at each swap, disk exhaustion during staging, third-party changed bytes, concurrent requests and simulated Steam updates.

Ship the first adapter only after measuring the game's actual embedded Electron/Chromium/worker Node versions in the isolated copy and compiling for their supported syntax and APIs. Use pnpm 12.27.0 and Node 24.23.0 for reproducible author tooling. On Apple Silicon, verify bundle layout, plist integrity, code signing/notarization and Gatekeeper launch/restore on a real machine, and repeat the same compiled-package proof. Validate generation on a second real game build, including absent/ambiguous matches. Neither a renamed fixture nor Rosetta execution qualifies for those gates.

## Launch attempts during Windows replacement

A2 stages and verifies full files and journal before renaming the executable to a same-volume recovery name as the first target swap. Require an atomic Windows rename that fails for a running image; qualify this on the specimen. While the original executable path is absent, normal launches fail before Electron starts. Publish the verified target executable at that path last, after verifying the complete generation. Restore uses the same order. If exclusion cannot be established, stop before modifying the archive. Recovery classifies each path by journaled digest and expected absence. Halt on an unexpected Steam replacement without overwriting it.

Attempt normal launch before, between every pair of swaps and immediately after publication in both install and restore. Race a running image and inject a concurrent Steam replacement. Require either a complete old/new launch or a failed launch while the path is absent, then verify a known generation boots after recovery. If Windows permits the interlock race or Steam can recreate a launchable mixed pair, block adapter release until exclusion is demonstrated.
