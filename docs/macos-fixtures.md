---
type: Reference
title: macOS game fixtures
description: Run macOS smoke checks with an isolated profile and prepare disposable game copies for checks that modify files.
---

# macOS game fixtures

## Smoke check

On macOS, you may launch the Steam-installed game directly for a smoke check. Create a fresh empty `<profile-dir>` and run `"<steam-app-bundle>/Contents/MacOS/Geoplanetical" "--user-data-dir=<profile-dir>"`. Inventory the installed bundle, Steam manifest and default game profile before launch and after the check. Steam may start during the launch. Record profile writes and full startup as separate observations.

In TASK-0105, six entries appeared in the temporary profile, confirming profile redirection. The check stopped when Steam started, so full startup remains unverified. The installed bundle, Steam manifest and default profile matched their pre-launch inventories.

## Per-run fixtures

A disposable run copy is the recommended target for checks that modify game files. Use the native installer instructions below for the supported Apple Silicon release.

1. Choose a canonical `<fixtures-root>` outside the repository, Steam, the default game profile, and `~/Applications`. Check that the fixture paths and protected locations are disjoint, including after resolving symlinks.
2. Create `<master-root>` at `<fixtures-root>/master-<build-id>` with `game` and `manifest` subdirectories. Copy the bundle with `ditto "<steam-app-bundle>" "<master-root>/game/Geoplanetical.app"` and the matching manifest with `ditto "<steam-manifest>" "<master-root>/manifest/appmanifest_940230.acf"`. Verify relative paths, file hashes and link targets against Steam. Require every symlink to be relative and resolve within the copied tree. Remove all write bits from master files and directories without following symlinks.
3. For each file-changing check, use `ditto` to copy the master to a fresh sibling `<run-id>` in kebab-case. Verify file identities are independent of the master and inventory the copy. Add owner write permission with `chmod u+w` on the run's regular files and directories only, preserving execute bits. Verify writability.
4. If the check launches the game, create an empty `<run-root>/profile` and run `"<run-root>/game/Geoplanetical.app/Contents/MacOS/Geoplanetical" "--user-data-dir=<run-root>/profile"`. Stop the check if Steam relaunches the installed game, because validation requires the modified copy to run.

## Native installer and recovery

This section describes the current installer. For Gate A use the isolated target, approved image and built entry points in the [accepted sequence](plan/implementation-sequence.md).

The native installer targets Apple Silicon and Steam app 940230, build 27160664 (Geoplanetical 1.2.2). Run `mise exec -- pnpm run installer status`, `mise exec -- pnpm run installer install --check-only`, or `mise exec -- pnpm run installer install`. The installer discovers the primary Steam library and custom libraries listed in `libraryfolders.vdf`. You can also supply both `--game-root <game-root>` and `--manifest-path <steam-manifest>`. For a live target, use the discovered canonical pair. Keep Geoplanetical closed and Steam and other writers idle during install and recovery.

The game root encloses `Geoplanetical.app`. The installer journals the loose simulation worker and ASAR under `Contents/Resources`, `Contents/Info.plist`, `Contents/_CodeSignature/CodeResources`, and `Contents/MacOS/Geoplanetical`. Its lock, stage, backups, and journal live outside the bundle. Before publication it verifies the vendor signature, patches the ASAR and plist on a private bundle copy, then shallow-signs and verifies the copy. The ASAR and signing sequence follows prior work in geoplanetical-mods. The spike's ad-hoc bundle passed `codesign --verify --deep --strict` and was rejected by `spctl --assess --type execute`.

After an interrupted install, close the game and rerun bare `install`. A `recovered` result means original bytes and permission bits were restored and the vendor signature verified. macOS provenance and quarantine attribute values may differ. Rerun to install after recovery. For a committed installation, bare `install` reports `already-installed`. Use Steam's Verify integrity of game files to repair the vendor installation if ordinary recovery fails.

For a live trial, record the pristine bundle inventory, keep the untouched original, and test a verified copy at the Steam path. Launch through Steam app 940230 with a fresh `--user-data-dir=<profile-dir>` and allow up to 120 seconds for renderer startup. If a damaged-app dialog appears, choose Cancel. Quit the game before replacing the bundle. Reinstate the untouched original, compare its full file inventory, and verify its signature with `codesign --verify --deep --strict`. Remove the trial copies, profiles, and trial-owned transaction entries after restoration verifies.

If install reports `app-management-required`, open System Settings → Privacy & Security → App Management and allow the app running the CLI, such as Terminal or iTerm. Run the installer again from that app with the game closed.
