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

A disposable run copy is the recommended target for checks that modify game files. ModKit game installation is supported on Windows.

1. Choose a canonical `<fixtures-root>` outside the repository, Steam, the default game profile, and `~/Applications`. Check that the fixture paths and protected locations are disjoint, including after resolving symlinks.
2. Create `<master-root>` at `<fixtures-root>/master-<build-id>` with `game` and `manifest` subdirectories. Copy the bundle with `ditto "<steam-app-bundle>" "<master-root>/game/Geoplanetical.app"` and the matching manifest with `ditto "<steam-manifest>" "<master-root>/manifest/appmanifest_940230.acf"`. Verify relative paths, file hashes and link targets against Steam. Require every symlink to be relative and resolve within the copied tree. Remove all write bits from master files and directories without following symlinks.
3. For each file-changing check, use `ditto` to copy the master to a fresh sibling `<run-id>` in kebab-case. Verify file identities are independent of the master and inventory the copy. Add owner write permission with `chmod u+w` on the run's regular files and directories only, preserving execute bits. Verify writability.
4. If the check launches the game, create an empty `<run-root>/profile` and run `"<run-root>/game/Geoplanetical.app/Contents/MacOS/Geoplanetical" "--user-data-dir=<run-root>/profile"`. Stop the check if Steam relaunches the installed game, because validation requires the modified copy to run.
